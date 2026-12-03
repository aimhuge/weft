// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./runner"; // codex-runner and runner-session import each other; entering through runner.ts is the order they expect
import { CODEX_PROMPT_CODE, promptFor } from "./codex-runner-prompt";
import type { Session } from "./runner-state";
let projectDir: string;
beforeEach(() => {
  projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-prompt-"));
});
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(projectDir, { recursive: true, force: true }); });

const session = (over: Record<string, unknown> = {}, spec: Record<string, unknown> = {}) =>
  ({ spec: { cwd: "/proj", permissionMode: "default", ...spec }, ...over }) as unknown as Session;

describe("promptFor", () => {
  it("wraps the text in Weft's instructions", () => {
    const text = promptFor(session({}, { cwd: "/nonexistent-weft-test-dir" }), "hello");
    expect(text).toContain("You are a Codex CLI thread managed by Weft");
    expect(text).toContain("make sure the pane shows something current");
    expect(text.endsWith("hello")).toBe(true);
  });

  it.each([["0", "mcp__github__pr"], ["1", "use `gh` in Bash"]])("names the available GitHub interface on worker=%s", (worker, expected) => {
    vi.stubEnv("WEFT_WORKER", worker);
    expect(promptFor(session({ sessionId: "saved" }, { cwd: projectDir }), "continue working")).toContain(expected);
  });

  it("drops project skills named in the spec's skillsOff from the skills list", () => {
    fs.mkdirSync(path.join(projectDir, ".claude", "skills", "deck"), { recursive: true });
    fs.writeFileSync(path.join(projectDir, ".claude", "skills", "deck", "SKILL.md"), "---\ndescription: Make a deck\n---\n");
    fs.mkdirSync(path.join(projectDir, ".claude", "skills", "slide"), { recursive: true });
    fs.writeFileSync(path.join(projectDir, ".claude", "skills", "slide", "SKILL.md"), "---\ndescription: Make a slide\n---\n");
    const text = promptFor(session({}, { cwd: projectDir, skillsOff: ["deck"] }), "hello");
    expect(text).toContain("# Skills");
    expect(text).toContain("- slide: Make a slide");
    expect(text).not.toContain("- deck:");
  });
});

it("hands the runner's BUILD fingerprint the module's functions", () => {
  expect(CODEX_PROMPT_CODE).toContain(promptFor);
});
