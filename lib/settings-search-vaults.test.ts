import { describe, expect, it } from "vitest";
import { searchSettings } from "./settings-search";
import { vaultHits } from "./settings-search-vaults";
import type { VaultSummary } from "./vault-view";

const secret = (name: string) => ({ name, environment: "development" as const, missing: false, tail: "9xyz", updatedAt: "" });
const shared = { org: { id: "o", slug: "a", name: "AimHuge" }, vaultId: "v", keyVersion: 1, serverVersion: 1, recoveryShownAt: null };
const groove: VaultSummary = { id: "github:fotoflo/groovenfill", label: "fotoflo/groovenfill", folder: "/dev/groovenfill", folders: [], secrets: [secret("STRIPE_SECRET_KEY"), secret("BLASTCP_TOKEN"), secret("ZED_ONE"), secret("ZED_TWO"), secret("ZED_THREE")], nudge: null, shared };
const weft: VaultSummary = { id: "github:aimhuge/weft", label: "aimhuge/weft", folder: "/dev/weft", folders: [], secrets: [secret("RESEND_KEY")], nudge: null };
const notes: VaultSummary = { id: "folder:/dev/notes", label: "notes", folder: "/dev/notes", folders: [], secrets: [], nudge: null };
const find = (q: string, vaults = [groove, weft, notes]) => searchSettings(q, 8, (t) => t, (words) => vaultHits(words, vaults));

describe("Settings search finds vaults", () => {
  it("by project or repo, landing on that vault", () => {
    const hit = find("groovenfill")[0]!;
    expect(hit).toMatchObject({ page: "secrets", title: "groovenfill", vault: "github:fotoflo/groovenfill", pageLabel: "Secrets" });
    expect(hit.hint).toBe("fotoflo/groovenfill · 5 secrets");
    expect(find("notes")[0]).toMatchObject({ vault: "folder:/dev/notes", hint: "0 secrets" });
    expect(find("aimhuge")[0]?.vault).toBe("github:aimhuge/weft");
  });

  it("by a secret's name, never its value", () => {
    expect(find("stripe")[0]).toMatchObject({ vault: "github:fotoflo/groovenfill", hint: "Has STRIPE_SECRET_KEY" });
    expect(find("zed").find((h) => h.vault === groove.id)?.hint).toBe("Has ZED_ONE, ZED_TWO, ZED_THREE");
    expect(find("key").find((h) => h.vault === groove.id)?.hint).toBe("Has STRIPE_SECRET_KEY");
    expect(find("9xyz").some((h) => h.vault)).toBe(false);
    const many = { ...groove, secrets: [...groove.secrets, secret("ZED_FOUR")] };
    expect(find("zed", [many]).find((h) => h.vault)?.hint).toBe("Has ZED_ONE, ZED_TWO, ZED_THREE and 1 more");
    expect(find("1 secret", [{ ...weft }]).find((h) => h.vault)).toBeUndefined();
  });

  it("by the sharing words, saying where each vault stands", () => {
    const hits = find("who has");
    expect(hits.find((h) => h.vault === groove.id)?.hint).toBe("Shared with AimHuge: who has it, Send to…");
    expect(hits.find((h) => h.vault === weft.id)?.hint).toBe("On this computer only: Share…");
    expect(find("groovenfill send")[0]?.hint).toMatch(/Send to…/);
    expect(find("share groovenfill", [{ ...groove, shared: { ...shared, org: { ...shared.org, name: "" } } }])[0]?.hint).toBe("Shared with a workspace: who has it, Send to…");
    expect(find("devices").some((h) => h.page === "devices")).toBe(true);
  });

  it("finds nothing for no words", () => {
    expect(vaultHits([], [groove])).toEqual([]);
    expect(find("zzzz")).toEqual([]);
  });

  it("names a one-secret vault in the singular", () => {
    expect(find("weft vault")[0]?.hint).toBe("aimhuge/weft · 1 secret");
  });
});
