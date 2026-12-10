import { beforeAll, describe, expect, it, vi } from "vitest";
import { createSend, listTargets, namesText } from "./vault-send.cjs";
import { acceptGrant, cryptoReady } from "./vault-grant.cjs";
import { fingerprint, formatFingerprint } from "./device-fingerprint.cjs";
import * as sodium from "./vault-crypto.cjs";

beforeAll(async () => {
  await cryptoReady(sodium);
  await sodium.ready();
});

type Row = { device_id: string; device_name: string; person: string; public_key: string; mine: boolean; last_seen_at: string | null };

// A Supabase stand-in: vault_send_targets answers `rows`, send_vault_device records each call (or fails for `refuse`).
function fakeDb(rows: Row[], refuse = new Set<string>()) {
  const sends: Record<string, unknown>[] = [];
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => Promise.resolve(answer(name, args)));
  function answer(name: string, args: Record<string, unknown>) {
    if (name === "vault_send_targets") return { data: rows, error: null };
    if (name === "send_vault_device") {
      if (refuse.has(String(args.p_device_id))) return { data: null, error: { message: "That Mac has been removed." } };
      sends.push(args);
      return { data: args.p_device_id, error: null };
    }
    return { data: null, error: { message: `unknown ${name}` } };
  }
  return { client: { supabase: { rpc } }, rpc, sends };
}

function setup(refuse?: Set<string>, prompt = vi.fn(() => Promise.resolve(true))) {
  const self = { ...sodium.newKeypair(), id: "air" };
  const mini = sodium.newKeypair();
  const ana = sodium.newKeypair();
  const rows: Row[] = [
    { device_id: "air", device_name: "m5air", person: "Alex", public_key: self.publicKey, mine: true, last_seen_at: null },
    { device_id: "mini", device_name: "Mac mini", person: "Alex", public_key: mini.publicKey, mine: true, last_seen_at: "2026-12-05T09:00:00Z" },
    { device_id: "ana", device_name: "MacBook", person: "Ana", public_key: ana.publicKey, mine: false, last_seen_at: null },
    { device_id: "bad", device_name: "Broken", person: "Ana", public_key: "not-a-key", mine: false, last_seen_at: null },
  ];
  const db = fakeDb(rows, refuse);
  const vault = { key: sodium.newVaultKey(), keyVersion: 3, label: "aimhuge/weft" };
  const send = createSend({ readServerVault: () => Promise.resolve(vault), device: self, sodium, prompt });
  return { db, vault, send, mini, ana, prompt };
}

describe("listTargets", () => {
  it("leaves out this Mac and a key with no fingerprint, and works the fingerprint out in main", async () => {
    const { db, mini } = setup();
    const list = await listTargets({ db: db.client.supabase, orgId: "o1", vaultId: "v1", selfId: "air" });
    expect(list.map((t) => t.id)).toEqual(["mini", "ana"]);
    expect(list[0]!.fingerprint).toBe(formatFingerprint(fingerprint(mini.publicKey)));
    expect(db.rpc).toHaveBeenCalledWith("vault_send_targets", { p_org_id: "o1", p_vault_id: "v1" });
  });

  it("says so when the server refuses", async () => {
    const rpc = () => Promise.resolve({ data: null, error: { message: "nope" } });
    await expect(listTargets({ db: { rpc }, orgId: "o1" })).rejects.toThrow(/Couldn't list your Macs: nope/);
  });
});

describe("sendTargets", () => {
  it("hands the board no public key", async () => {
    const { db, send } = setup();
    const list = await send.sendTargets({ orgId: "o1", vaultId: null, accountClient: db.client });
    expect(list).toHaveLength(2);
    expect(list.every((t) => !("publicKey" in t))).toBe(true);
  });
});

describe("sendTo", () => {
  it("seals the key to each picked Mac after one Touch ID naming them, and the Mac opens it", async () => {
    const { db, send, vault, mini, ana, prompt } = setup();
    const result = await send.sendTo({ vaultId: "v1", orgId: "o1", deviceIds: ["mini", "ana"], accountClient: db.client });
    expect(result).toEqual({ sent: ["Mac mini", "MacBook"], failed: [] });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(prompt).toHaveBeenCalledWith("send every key in aimhuge/weft to Mac mini and Ana's MacBook");
    const [toMini, toAna] = db.sends;
    expect(toMini).toMatchObject({ p_vault_id: "v1", p_device_id: "mini", p_public_key: mini.publicKey, p_key_version: 3, p_from_device: "air" });
    expect(acceptGrant({ vault: {}, myDevice: mini, wrappedKey: String(toMini!.p_wrapped_key) }).key).toBe(vault.key);
    expect(acceptGrant({ vault: {}, myDevice: ana, wrappedKey: String(toAna!.p_wrapped_key) }).key).toBe(vault.key);
  });

  it("seals only to Macs the server lists, never an id the board made up", async () => {
    const { db, send, prompt } = setup();
    expect(await send.sendTo({ vaultId: "v1", orgId: "o1", deviceIds: ["stranger", "air"], accountClient: db.client })).toEqual({ sent: [], failed: [] });
    expect(prompt).not.toHaveBeenCalled();
  });

  it("sends nothing when Touch ID is cancelled", async () => {
    const { db, send } = setup(undefined, vi.fn(() => Promise.resolve(false)));
    expect(await send.sendTo({ vaultId: "v1", orgId: "o1", deviceIds: ["mini"], accountClient: db.client })).toEqual({ denied: true });
    expect(db.sends).toEqual([]);
  });

  it("keeps going past a Mac the server refuses, and says which", async () => {
    const { db, send } = setup(new Set(["mini"]));
    const result = await send.sendTo({ vaultId: "v1", orgId: "o1", deviceIds: ["mini", "ana"], accountClient: db.client });
    expect(result).toEqual({ sent: ["MacBook"], failed: [{ name: "Mac mini", error: "That Mac has been removed." }] });
  });
});

describe("namesText", () => {
  it("names your own Macs plainly and a teammate's with whose", () => {
    expect(namesText([{ name: "Mac mini", mine: true, person: "" }])).toBe("Mac mini");
    expect(namesText([{ name: "A", mine: true }, { name: "B", mine: false, person: "Ana" }, { name: "C", mine: true }])).toBe("A, Ana's B and C");
  });
});
