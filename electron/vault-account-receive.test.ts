import fs from "node:fs";
import { hashOf } from "./vault-sync-files.cjs";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as sodium from "./vault-crypto.cjs";
import { createVaultStore } from "./vault-store.cjs";
import { createVaultSync } from "./vault-sync.cjs";
import { sharedDeps } from "./vault-shared-deps.cjs";
import { receiveAccountGrants } from "./vault-account-receive.cjs";
import { fakeDb, tmp } from "./vault-sync.harness";

beforeAll(() => sodium.ready());

describe("account device grants received before local adoption", () => {
  it("opens the device box, pulls the encrypted rows without a checkout, and skips an up-to-date shadow", async () => {
    const dir = tmp();
    const device = { ...sodium.newKeypair(), id: "d1" };
    const key = sodium.newVaultKey();
    const wrapped = sodium.wrapKey(key, device.publicKey);
    const db = fakeDb();
    const row = { vault_id: "v1", org_id: "o1", repo: "a/b", key_version: 1, wrapped_key: wrapped, server_version: 1 };
    const rpc = vi.fn(() => Promise.resolve({ data: [row] }));
    const accountClient = { supabase: { ...db.client, rpc }, getClaims: () => ({ sub: "u1" }) };
    const sync = createVaultSync({ accountClient, dir });
    const store = createVaultStore({ dir, device, sodium, sync });
    db.tables.vaults.push({ id: "v1", org_id: "o1", server_version: 1, current_key_version: 1 });
    db.tables.devices.push({ id: "d1", public_key: device.publicKey, revoked_at: null });
    db.tables.vault_grants.push({ vault_id: "v1", device_id: "d1", key_version: 1, wrapped_key: wrapped });
    const box = sodium.encrypt("fixture-value", key, sodium.aad("github:a/b", "KEY", "development", 1));
    db.tables.vault_secrets.push({ ...box, id: "r1", vault_id: "v1", name: "KEY", environment: "development", key_version: 1, row_version: 1, is_blank: false });
    const onChange = vi.fn();
    const deps = sharedDeps({ vaultDir: dir, device, sodium, sync, idOf: vi.fn(), storeReady: () => Promise.resolve(store), onChange });
    const receive = () => receiveAccountGrants({ accountClient, device, sodium, ...deps });

    // The first box is malformed. The same grant remains eligible on the next overview.
    rpc.mockResolvedValueOnce({ data: [{ ...row, wrapped_key: "bad-box" }] });
    expect(await receive()).toEqual([]);
    // Interrupt the shadow write after the server returned the ciphertext. Its cursor must
    // remain behind the server until those rows actually reach the local file.
    const rename = fs.renameSync;
    let shadowWrites = 0;
    const interrupted = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(to).endsWith(`/${hashOf("github:a/b")}.json`) && ++shadowWrites === 2) throw new Error("interrupted write");
      rename(from, to);
    });
    try {
      expect(await receive()).toEqual([]);
    } finally {
      interrupted.mockRestore();
    }
    expect(await receive()).toEqual(["a/b"]);
    expect(store.get("github:a/b", "KEY", "development")).toBe("fixture-value");
    expect(await receive()).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("my_account_device_grants", { p_device_id: "d1" });
    expect(JSON.stringify(db.tables)).not.toContain("fixture-value");
  });

  it("leaves a different workspace's local vault alone", async () => {
    const row = { repo: "a/b", vault_id: "other", key_version: 1, server_version: 1 };
    const adoptRepo = vi.fn();
    const opened = await receiveAccountGrants({
      accountClient: { supabase: { rpc: () => Promise.resolve({ data: [row] }) } },
      device: { ...sodium.newKeypair(), id: "d1" }, sodium,
      sharedForRepo: () => ({ vaultId: "current" }), adoptRepo,
    });
    expect(opened).toEqual([]);
    expect(adoptRepo).not.toHaveBeenCalled();
  });
});
