import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { cloneErrorText, cloneInto, expandHome } from "./clone-into";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "clone-into-"));

describe("expandHome", () => {
  it("expands ~ and ~/x, leaves the rest", () => {
    expect(expandHome("~", "/h")).toBe("/h");
    expect(expandHome(" ~/dev/x ", "/h")).toBe("/h/dev/x");
    expect(expandHome("/abs", "/h")).toBe("/abs");
    expect(expandHome("~/x")).toBe(path.join(os.homedir(), "x"));
  });
});

describe("cloneErrorText", () => {
  it("says a private repo plainly", () => {
    expect(cloneErrorText("a/b", new Error("GraphQL: Could not resolve to a Repository with the name 'a/b'."))).toMatch(/^Your GitHub account can't reach a\/b\. It's private/);
  });
  it("covers a missing and a signed-out gh, and anything else", () => {
    expect(cloneErrorText("a/b", Object.assign(new Error("x"), { code: "ENOENT" }))).toMatch(/isn't installed/);
    expect(cloneErrorText("a/b", new Error("run gh auth login"))).toMatch(/isn't signed in/);
    expect(cloneErrorText("a/b", "line1\nline2\nline3")).toBe("Couldn't clone a/b: line2 line3");
  });
});

describe("cloneInto", () => {
  it("clones into a new folder, making its parent", async () => {
    const target = path.join(tmp(), "deep", "repo");
    const clone = vi.fn(() => Promise.resolve());
    expect(await cloneInto("a/b", target, clone)).toBe(target);
    expect(clone).toHaveBeenCalledWith("a/b", target);
    expect(fs.existsSync(path.dirname(target))).toBe(true);
  });

  it("uses an empty folder, refuses one with something in it or a file", async () => {
    const empty = tmp();
    await expect(cloneInto("a/b", empty, vi.fn(() => Promise.resolve()))).resolves.toBe(empty);
    const full = tmp();
    fs.writeFileSync(path.join(full, "x"), "");
    await expect(cloneInto("a/b", full, vi.fn())).rejects.toThrow(/already has something/);
    await expect(cloneInto("a/b", path.join(full, "x"), vi.fn())).rejects.toThrow(/already has something/);
  });

  it("answers a folder that's already a clone of the repo without cloning", async () => {
    const dir = tmp();
    fs.mkdirSync(path.join(dir, ".git"));
    fs.writeFileSync(path.join(dir, ".git", "config"), '[remote "origin"]\n\turl = git@github.com:A/B.git\n');
    const clone = vi.fn();
    expect(await cloneInto("a/b", dir, clone)).toBe(dir);
    expect(clone).not.toHaveBeenCalled();
  });

  it("refuses a bad name or a relative folder", async () => {
    await expect(cloneInto("nope", "/tmp/x", vi.fn())).rejects.toThrow(/owner\/name/);
    await expect(cloneInto("a/b", "dev/x", vi.fn())).rejects.toThrow(/full folder path/);
  });

  it("words a failed clone", async () => {
    const target = path.join(tmp(), "r");
    await expect(cloneInto("a/b", target, vi.fn(() => Promise.reject(new Error("Could not resolve to a Repository"))))).rejects.toThrow(/can't reach a\/b/);
  });
});
