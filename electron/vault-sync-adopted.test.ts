// The sync engine's "this Mac opened the vault" line (electron/vault-sync.cjs adopted): one device.adopted
// event, so the computers that sent the key read "Has it" in Who has it. Best effort: it never throws.
import { describe, expect, it, vi } from "vitest";
import { createVaultSync } from "./vault-sync.cjs";
import { fakeDb, tmp } from "./vault-sync.harness";

const ID = "github:a/b";

// A sync on a vault the team shares, with this Mac's device registered.
function setup({ register = true } = {}) {
  const dir = tmp();
  const db = fakeDb();
  db.tables.vaults.push({ id: "v1", org_id: "o1", server_version: 1, current_key_version: 1 });
  db.tables.devices.push({ id: "d1", public_key: "PK", revoked_at: null });
  db.tables.vault_grants.push({ vault_id: "v1", device_id: "d1", key_version: 1, wrapped_key: "W" });
  const sync = createVaultSync({ accountClient: { supabase: db.client, getClaims: () => ({ sub: "u1", email: "me@x.dev" }) }, dir, now: () => 0 });
  sync.markShared(ID, { orgId: "o1", vaultId: "v1", repo: "a/b", keyVersion: 1 });
  if (register) sync.useDevice("PK");
  return { dir, db, sync };
}

describe("adopted", () => {
  it("tells the server this computer opened the vault, once per key version", async () => {
    const { db, sync } = setup();
    expect(await sync.adopted(ID)).toBe(true);
    expect(db.tables.vault_events).toEqual([expect.objectContaining({ vault_id: "v1", device_id: "d1", action: "device.adopted", metadata: { key_version: 1 } })]);
    // The second call finds the line already there and says so again, without a second one.
    expect(await sync.adopted(ID)).toBe(true);
    expect(db.tables.vault_events.filter((e) => e.action === "device.adopted")).toHaveLength(1);
  });

  it("says nothing when the vault isn't shared", async () => {
    const { db, sync } = setup();
    const rpc = vi.spyOn(db.client, "rpc");
    expect(await sync.adopted("github:x/y")).toBe(false);
    // The server is never asked: there is no vault to ask about.
    expect(rpc).not.toHaveBeenCalled();
  });

  it("says nothing when this computer has no device id yet", async () => {
    const { db, sync } = setup({ register: false });
    const rpc = vi.spyOn(db.client, "rpc");
    expect(await sync.adopted(ID)).toBe(false);
    // The server is never asked: there is no device to name.
    expect(rpc).not.toHaveBeenCalled();
    expect(db.tables.vault_events.filter((e) => e.action === "device.adopted")).toEqual([]);
  });

  it("says nothing when the server refuses, and nothing when the call throws", async () => {
    const { db } = setup();
    // A refusal the server answers with.
    const refuseRpc = vi.fn(() => Promise.resolve({ data: null, error: { message: "permission denied" }, status: 403 }));
    const refused = createVaultSync({ accountClient: { supabase: { ...db.client, rpc: refuseRpc }, getClaims: () => ({ sub: "u1" }) }, dir: tmp(), now: () => 0 });
    refused.markShared(ID, { orgId: "o1", vaultId: "v1", repo: "a/b", keyVersion: 1 });
    refused.useDevice("PK");
    expect(await refused.adopted(ID)).toBe(false);
    expect(refuseRpc).toHaveBeenCalledWith("vault_adopted", { p_vault_id: "v1", p_device_id: "d1" });

    // And a call that never comes back.
    const boomRpc = vi.fn(() => Promise.reject(new TypeError("fetch failed")));
    const threw = createVaultSync({ accountClient: { supabase: { ...db.client, rpc: boomRpc }, getClaims: () => ({ sub: "u1" }) }, dir: tmp(), now: () => 0 });
    threw.markShared(ID, { orgId: "o1", vaultId: "v1", repo: "a/b", keyVersion: 1 });
    threw.useDevice("PK");
    expect(await threw.adopted(ID)).toBe(false);
    expect(boomRpc).toHaveBeenCalledWith("vault_adopted", { p_vault_id: "v1", p_device_id: "d1" });
  });
});
