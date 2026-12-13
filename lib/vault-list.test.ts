import { describe, expect, it } from "vitest";
import { blanksCount, projectName, repoLine, secretsCount, sharingLine } from "./vault-list";
import type { VaultSummary } from "./vault-view";
import type { VaultHolder } from "./vault-holders";

const secret = (name: string, missing = false, environment: "development" | "production" = "development") => ({ name, environment, missing, tail: "", updatedAt: "" });
const v = (over: Partial<VaultSummary> = {}): VaultSummary => ({ id: "github:fotoflo/groovenfill", label: "fotoflo/groovenfill", folder: "/dev/groovenfill", folders: [], secrets: [], nudge: null, ...over });
const shared = { org: { id: "o", slug: "a", name: "AimHuge" }, vaultId: "v", keyVersion: 1, serverVersion: 1, recoveryShownAt: null };
const holder = (state: VaultHolder["state"]): VaultHolder => ({ id: state, name: "x", platform: null, person: "", mine: true, state, at: null, grantedBy: null });

describe("Settings → Secrets' vault rows", () => {
  it("names the project by its folder, and the repo only when it adds something", () => {
    expect(projectName(v())).toBe("groovenfill");
    expect(projectName(v({ folder: "C:\\dev\\site\\" }))).toBe("site");
    expect(projectName(v({ folder: "" }))).toBe("fotoflo/groovenfill");
    expect(repoLine(v())).toBe("fotoflo/groovenfill");
    expect(repoLine(v({ id: "github:o/groovenfill", folder: "/x/o" }))).toBe("o/groovenfill");
    expect(repoLine(v({ id: "folder:/dev/notes" }))).toBe("");
  });

  it("counts names once across environments, and the blanks", () => {
    const secrets = [secret("A"), secret("A", false, "production"), secret("B", true), secret("B", true, "production")];
    expect(secretsCount(v({ secrets }))).toBe("2 secrets");
    expect(secretsCount(v({ secrets: [secret("A")] }))).toBe("1 secret");
    expect(blanksCount(v({ secrets }))).toBe(1);
  });

  it("says who it's shared with and who has it, or where a local vault stands", () => {
    expect(sharingLine(v({ shared }), [holder("has"), holder("sent")])).toBe("Shared with AimHuge · 1 computer has it · 1 waiting");
    expect(sharingLine(v({ shared: { ...shared, org: { ...shared.org, name: "" } } }), null)).toBe("Shared with a workspace");
    expect(sharingLine(v({ shared }), [holder("removed")])).toBe("Shared with AimHuge");
    expect(sharingLine(v(), null)).toBe("On this computer only");
    expect(sharingLine(v({ id: "folder:/x" }), null)).toBe("No GitHub repo, so it stays here");
    const join = { vaultId: "v", orgId: "o", repo: "r/r", fingerprint: "f" };
    expect(sharingLine(v({ join: { ...join, state: "granted" } }), null)).toBe("Sent to this computer: accept it");
    expect(sharingLine(v({ join: { ...join, state: "asked" }, requests: [{ id: "p", person: "U", deviceName: "d", fingerprint: "f" }] }), null)).toBe("Shared from another computer · 1 asking to join");
  });
});
