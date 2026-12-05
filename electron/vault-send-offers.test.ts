import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createSendOffers, offerNotice, offeredStore, RECENT_MS } from "./vault-send-offers.cjs";

const NOW = Date.parse("2026-12-05T09:00:00Z");
const mini = { id: "mini", name: "Mac mini", person: "Alex", mine: true, fingerprint: "f1", lastSeenAt: "2026-12-05T08:00:00Z" };
const ana = { id: "ana", name: "MacBook", person: "Ana", mine: false, fingerprint: "f2", lastSeenAt: null };
const old = { id: "old", name: "iMac", person: "Alex", mine: true, fingerprint: "f3", lastSeenAt: new Date(NOW - RECENT_MS - 1).toISOString() };
const vault = { label: "aimhuge/weft", folder: "/w", shared: { vaultId: "v1", org: { id: "o1" } } };

function setup(targets: unknown[]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "offers-"));
  const notifyUser = vi.fn();
  const onChange = vi.fn();
  const sendTargets = vi.fn(() => Promise.resolve(targets));
  const offers = createSendOffers({ dir, accountClient: {}, notifyUser, onChange, now: () => NOW });
  return { dir, notifyUser, onChange, sendTargets, offers, api: { sendTargets } };
}

describe("offerNotice", () => {
  it("names the teammate and the repo", () => {
    expect(offerNotice({ label: "aimhuge/weft", fresh: [ana, { ...ana, name: "Desktop" }] })).toEqual({ title: "🔐 Ana joined Weft on MacBook", body: "They work on aimhuge/weft. Send them its secrets (and 1 more)? Open 🔐 → Send to…" });
    expect(offerNotice({ label: "x", fresh: [] })).toBeNull();
  });
});

describe("createSendOffers", () => {
  it("tells once per Mac and vault, across launches, and lists them for the drawer", async () => {
    const { dir, notifyUser, onChange, sendTargets, offers, api } = setup([mini, ana]);
    await offers.check(api, [vault]);
    expect(sendTargets).toHaveBeenCalledWith({ orgId: "o1", vaultId: "v1", accountClient: {} });
    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(offers.sendable("v1")).toEqual(["MacBook"]);
    expect(notifyUser).toHaveBeenCalledWith(expect.objectContaining({ title: "🔐 Ana joined Weft on MacBook" }));
    expect(onChange).toHaveBeenCalledWith("/w");
    await offers.check(api, [vault]);
    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    const again = createSendOffers({ dir, accountClient: {}, notifyUser, onChange, now: () => NOW });
    await again.check(api, [vault]);
    expect(notifyUser).toHaveBeenCalledTimes(1);
    expect(offeredStore(dir).has("v1", "ana")).toBe(true);
  });

  it("leaves out a Mac not seen for a month, and local vaults", async () => {
    const { notifyUser, sendTargets, offers, api } = setup([mini, { ...old, mine: false }]);
    await offers.check(api, [vault, { label: "local", folder: "/l" }]);
    expect(sendTargets).toHaveBeenCalledTimes(1);
    expect(notifyUser).not.toHaveBeenCalled();
    expect(offers.sendable("v1")).toEqual([]);
    expect(offers.sendable(undefined)).toEqual([]);
  });

  it("shrugs off a vault it can't list, and does nothing signed out or in an older API", async () => {
    const { notifyUser, offers } = setup([]);
    await offers.check({ sendTargets: () => Promise.reject(new Error("offline")) }, [vault]);
    await offers.check({}, [vault]);
    expect(notifyUser).not.toHaveBeenCalled();
    const signedOut = createSendOffers({ dir: os.tmpdir(), notifyUser, onChange: vi.fn() });
    await signedOut.check({ sendTargets: vi.fn() }, [vault]);
    expect(notifyUser).not.toHaveBeenCalled();
  });

  it("reads a broken offered file as empty", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "offers-"));
    fs.writeFileSync(path.join(dir, "send-offered.json"), "[1,2]");
    expect(offeredStore(dir).has("v1", "mini")).toBe(false);
  });
});
