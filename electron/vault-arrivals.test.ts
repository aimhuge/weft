import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { arrivalsFrom, arrivalsHere, reposOf } from "./vault-arrivals.cjs";
import { hashOf } from "./vault-sync-files.cjs";

type Join = { vaultId: string; orgId: string; repo: string; state: "none" | "asked" | "granted"; fingerprint: string; from?: { device: string; person: string } };
const join = (over: Partial<Join>): Join => ({ vaultId: "v1", orgId: "o1", repo: "fotoflo/groovenfill", state: "granted", fingerprint: "f", from: { device: "MacBook-Air-3", person: "Alex" }, ...over });
const joins = (...list: Join[]) => new Map(list.map((j) => [j.repo, j]));

describe("arrivalsFrom", () => {
  it("lists a vault sent here for a repo with no board project", () => {
    expect(arrivalsFrom({ joins: joins(join({})), projectRepos: new Set(), opened: () => false })).toEqual([
      { vaultId: "v1", orgId: "o1", repo: "fotoflo/groovenfill", from: { device: "MacBook-Air-3", person: "Alex" } },
    ]);
  });

  it("leaves out a repo on the board (any case), one already opened, an Ask to join and a Mac still asking", () => {
    const list = joins(
      join({ repo: "Fotoflo/Groovenfill" }),
      join({ repo: "a/opened", vaultId: "2" }),
      join({ repo: "a/approved", vaultId: "3", from: undefined }),
      join({ repo: "a/asked", vaultId: "4", state: "asked" }),
    );
    expect(arrivalsFrom({ joins: list, projectRepos: new Set(["fotoflo/groovenfill"]), opened: (r) => r === "a/opened" })).toEqual([]);
  });

  it("sorts by repo", () => {
    const list = joins(join({ repo: "z/z", vaultId: "1" }), join({ repo: "a/a", vaultId: "2" }));
    expect(arrivalsFrom({ joins: list, projectRepos: new Set(), opened: () => false }).map((a) => a.repo)).toEqual(["a/a", "z/z"]);
  });
});

describe("reposOf", () => {
  it("keeps GitHub vault ids, lower case", () => {
    expect([...reposOf(["github:Aimhuge/Weft", "folder:/tmp/x"])]).toEqual(["aimhuge/weft"]);
  });
});

describe("arrivalsHere", () => {
  it("treats a vault with a .shared.json here as opened", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arrivals-"));
    fs.writeFileSync(path.join(dir, `${hashOf("github:a/opened")}.shared.json`), JSON.stringify({ orgId: "o1", vaultId: "2", repo: "a/opened", keyVersion: 1 }));
    const list = joins(join({ repo: "a/opened", vaultId: "2" }), join({ repo: "a/new", vaultId: "3" }));
    expect(arrivalsHere({ joins: list, placed: new Set(), dir }).map((a) => a.repo)).toEqual(["a/new"]);
  });
});
