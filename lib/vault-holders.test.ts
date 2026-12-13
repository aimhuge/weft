import { describe, expect, it } from "vitest";
import { computerName, holderCounts, holderDetail, holdersText, sharedHoldersText, sortHolders, whenText, type VaultHolder } from "./vault-holders";

const h = (over: Partial<VaultHolder> = {}): VaultHolder => ({ id: "d", name: "Weft on m1mini", platform: "darwin", person: "Alex", mine: true, state: "has", at: null, grantedBy: null, ...over });

describe("who has a vault", () => {
  it("names a computer without the app and .local", () => {
    expect(computerName("Weft on MacBook-Air-3.local")).toBe("MacBook-Air-3");
    expect(computerName("Nuka-Cola")).toBe("Nuka-Cola");
    expect(computerName("Weft on ")).toBe("Weft on ");
  });

  it("counts who has it and who is waiting", () => {
    const list = [h(), h({ state: "has" }), h({ state: "sent" }), h({ state: "asked" }), h({ state: "removed" })];
    expect(holderCounts(list)).toEqual({ have: 2, waiting: 2 });
    expect(holdersText(list)).toBe("2 computers have it · 2 waiting");
    expect(holdersText([h()])).toBe("1 computer has it");
    expect(holdersText([h({ state: "sent" })])).toBe("1 waiting");
    expect(holdersText([h({ state: "removed" })])).toBe("");
  });

  it("puts the count after who it's shared with", () => {
    expect(sharedHoldersText("AimHuge", [h(), h({ state: "sent" })])).toBe("Shared with AimHuge · 1 computer has it · 1 waiting");
    expect(sharedHoldersText("", [])).toBe("Shared with a workspace");
  });

  it("sorts has it, waiting, removed, yours first", () => {
    const list = [h({ id: "r", state: "removed" }), h({ id: "t", mine: false, name: "b" }), h({ id: "s", state: "sent" }), h({ id: "m", name: "a" }), h({ id: "q", state: "asked" })];
    expect(sortHolders(list).map((x) => x.id)).toEqual(["m", "t", "s", "q", "r"]);
  });

  it("writes when, or nothing for a missing or bad time", () => {
    expect(whenText(null)).toBe("");
    expect(whenText("not a date")).toBe("");
    expect(whenText("2026-12-13T11:24:52Z", "en-US")).toMatch(/Dec 13/);
  });

  it("says whose, and when and by which computer", () => {
    const at = "2026-12-13T11:24:52Z";
    expect(holderDetail(h({ state: "sent", at, grantedBy: "Weft on MacBook-Air-3.local" }), "en-US")).toMatch(/^yours · sent Dec 13.* by MacBook-Air-3$/);
    expect(holderDetail(h({ state: "sent", grantedBy: "Weft on x" }))).toBe("yours · sent by x");
    expect(holderDetail(h({ mine: false, person: "Utsho", state: "asked", at }), "en-US")).toMatch(/^Utsho · asked Dec 13/);
    expect(holderDetail(h({ mine: false, person: "", state: "asked" }))).toBe("a teammate");
    expect(holderDetail(h({ state: "removed", at }), "en-US")).toMatch(/^yours · removed Dec 13/);
    expect(holderDetail(h({ state: "removed" }))).toBe("yours");
    expect(holderDetail(h({ at }), "en-US")).toMatch(/^yours · shared it Dec 13/);
    expect(holderDetail(h())).toBe("yours");
  });
});
