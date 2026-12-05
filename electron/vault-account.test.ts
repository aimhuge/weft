import { beforeAll, expect, it, vi } from "vitest";
import { createAccountVaults } from "./vault-account.cjs";
import * as crypto from "./vault-crypto.cjs";

beforeAll(() => crypto.ready());

function setup() {
  const account = crypto.newKeypair();
  const device = { ...crypto.newKeypair(), id: "mini" };
  const uid = crypto.randomBytes(8).join("-");
  const rows = new Map<string, unknown>();
  type Rpc = (name: string, args?: unknown) => Promise<{ data: unknown; error: null }>;
  const rpc = vi.fn<Rpc>((name) => Promise.resolve({ data: rows.get(name) ?? [], error: null }));
  const maybeSingle = vi.fn((): Promise<{ data: { public_key: string } | null; error?: unknown }> => Promise.resolve({ data: { public_key: account.publicKey } }));
  const insert = vi.fn((): Promise<{ error: { code: string } | null }> => Promise.resolve({ error: null }));
  const from = () => ({ select: () => ({ eq: () => ({ maybeSingle }) }), insert });
  const keychain = {
    available: vi.fn(() => Promise.resolve(true)),
    create: vi.fn(() => Promise.resolve(account.publicKey)),
    has: vi.fn(() => Promise.resolve(true)),
    get: vi.fn((): Promise<{ privateKey?: string; declined?: boolean }> => Promise.resolve({ privateKey: account.privateKey })),
  };
  const vault = { key: crypto.newVaultKey(), label: "repo", keyVersion: 1 };
  const readServerVault = vi.fn(() => Promise.resolve(vault));
  const adoptRepo = vi.fn(() => Promise.resolve());
  const api = createAccountVaults({
    accountClient: { supabase: { from, rpc }, getClaims: () => ({ sub: uid }) },
    device, keychain, sodium: crypto, prompt: vi.fn(), readServerVault, adoptRepo,
  });
  return { api, account, device, uid, rows, rpc, keychain, vault, readServerVault, adoptRepo, maybeSingle, insert };
}

it("uses one authenticated key read to open every account grant and seal it to this device", async () => {
  const f = setup();
  f.rows.set("account_vaults_for", ["one", "two"].map((repo) => ({
    repo, vault_id: repo, org_id: "org", key_version: 1, wrapped_key: crypto.wrapKey(f.vault.key, f.account.publicKey),
  })));
  await f.api.upkeep();
  expect(f.keychain.get).toHaveBeenCalledExactlyOnceWith(f.uid, f.account.publicKey);
  expect(f.adoptRepo).toHaveBeenCalledTimes(2);
  for (const [name, args] of f.rpc.mock.calls) {
    if (name !== "self_grant_vault_device") continue;
    const grant = args as { p_public_key: string; p_wrapped_key: string };
    expect(grant.p_public_key).toBe(f.device.publicKey);
    expect(crypto.unwrapKey(grant.p_wrapped_key, f.device)).toBe(f.vault.key);
  }
});

it("requires the account public key to match this Mac's Keychain and the grant recipient", async () => {
  const f = setup();
  const target = { vault_id: "one", key_version: 1, public_key: f.account.publicKey };
  f.rows.set("account_vault_gaps", [target]);
  f.keychain.has.mockResolvedValueOnce(false);
  await f.api.upkeep();
  expect(f.readServerVault).not.toHaveBeenCalled();
  f.rows.set("account_vault_gaps", [{ ...target, public_key: crypto.newKeypair().publicKey }, target]);
  await f.api.upkeep();
  expect(f.readServerVault).toHaveBeenCalledTimes(1);
  const params = f.rpc.mock.calls.find(([name]) => name === "grant_account_vault")?.[1] as { p_wrapped_key: string };
  expect(crypto.unwrapKey(params.p_wrapped_key, f.account)).toBe(f.vault.key);
});

it("leaves grants pending and respects a declined Keychain read for the rest of this launch", async () => {
  const f = setup();
  f.rows.set("account_vaults_for", [{ repo: "one" }]);
  f.keychain.get.mockResolvedValue({ declined: true });
  await f.api.upkeep();
  await f.api.upkeep();
  expect(f.keychain.get).toHaveBeenCalledTimes(1);
  expect(f.adoptRepo).not.toHaveBeenCalled();
});

it("preserves a candidate across uncertain registration and distinguishes a server error from a missing key", async () => {
  const f = setup();
  f.maybeSingle.mockResolvedValueOnce({ data: null, error: "offline" });
  await expect(f.api.ensureKey()).rejects.toThrow("read");
  expect(f.keychain.create).not.toHaveBeenCalled();
  f.maybeSingle.mockResolvedValueOnce({ data: null }).mockResolvedValueOnce({ data: null });
  f.insert.mockResolvedValueOnce({ error: { code: "network" } });
  await expect(f.api.ensureKey()).rejects.toThrow("register");
  await expect(f.api.ensureKey()).resolves.toEqual({ keychain: "ready", publicKey: f.account.publicKey });
  expect(f.keychain.create).toHaveBeenCalledTimes(1);
});

it("offers email for an existing vault when only the new Mac's Keychain has the account key", async () => {
  const f = setup();
  expect(await f.api.status()).toEqual({ keychain: "ready" });
  f.rows.set("my_mac_confirmation", [{ needs_email: true, state: "confirmed", holder: "Office Mac" }]);
  expect(await f.api.status()).toEqual({
    keychain: "ready", confirm: { state: "confirmed", sentTo: null, holder: "Office Mac" },
  });
});
