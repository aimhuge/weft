import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as sodium from "./vault-crypto.cjs";
import { createVault } from "./vault.cjs";
import { loadDeviceKey } from "./device-key.cjs";

// A vault another computer sent here for a repo with no board project (docs/architecture/teams-vault.md, "Receiving a
// vault on a computer without the repo"), end to end through vault.overview: the overview's arrivals and the notice.
const safeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (text: string) => Buffer.from(`w:${text}`),
  decryptString: (buf: Buffer) => buf.toString().slice(2),
};

// A server holding two vaults granted to this computer by m5air: owner/repo (on the board) and fotoflo/groovenfill (not).
function server(publicKey: () => string) {
  const tables: Record<string, () => unknown[]> = {
    vaults: () => [{ id: "v1", org_id: "o1", repo: "owner/repo" }, { id: "v2", org_id: "o1", repo: "fotoflo/groovenfill" }],
    vault_grants: () => [{ vault_id: "v1", device: { public_key: publicKey() } }, { vault_id: "v2", device: { public_key: publicKey() } }],
  };
  const rpcs: Record<string, () => unknown> = {
    incoming_vault_shares: () => ["v1", "v2"].map((vault_id) => ({ vault_id, device_public_key: publicKey(), from_device: "m5air", from_person: "Alex" })),
  };
  const builder = (table: string): Record<string, unknown> => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "is", "not", "order", "limit"]) b[m] = () => b;
    b.maybeSingle = () => Promise.resolve({ data: table === "devices" ? { id: "d1", public_key: publicKey(), revoked_at: null } : null, error: null });
    b.then = (done: (r: unknown) => unknown) => Promise.resolve({ data: tables[table]?.() ?? [], error: null }).then(done);
    return b;
  };
  return { signedIn: () => true, getClaims: () => ({ sub: "user-1" }), supabase: { from: builder, rpc: (name: string) => Promise.resolve({ data: rpcs[name]?.() ?? [], error: null }) } };
}

describe("vault.overview's arrivals", () => {
  it("lists a vault sent here for a repo with no board project, and the notice says Set it up", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "weft-data-"));
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "weft-proj-"));
    await sodium.ready();
    const key = loadDeviceKey({ dir: dataDir, safeStorage, crypto: sodium });
    const notifyUser = vi.fn();
    const run = () => Promise.resolve("git@github.com:Owner/Repo.git");
    const vault = createVault({ dataDir, safeStorage, sodium, prompt: vi.fn(), clipboard: { writeText: vi.fn(), readText: () => "" }, run, notifyUser, accountClient: server(() => key.publicKey) as unknown as null });
    const result = await vault.overview([folder]);
    expect(result.arrivals).toEqual([{ vaultId: "v2", orgId: "o1", repo: "fotoflo/groovenfill", from: { device: "m5air", person: "Alex" } }]);
    expect(result.vaults[0]!.join).toMatchObject({ vaultId: "v1", state: "granted" });
    // One of the two is on the board, so the launch's one notice keeps the Accept words.
    expect(notifyUser).toHaveBeenCalledTimes(1);
    vault.close();
  });

  it("lists everything sent, with Set it up words, on a computer with no projects yet", async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "weft-data-"));
    await sodium.ready();
    const key = loadDeviceKey({ dir: dataDir, safeStorage, crypto: sodium });
    const notifyUser = vi.fn();
    const vault = createVault({ dataDir, safeStorage, sodium, prompt: vi.fn(), clipboard: { writeText: vi.fn(), readText: () => "" }, run: () => Promise.resolve(""), notifyUser, accountClient: server(() => key.publicKey) as unknown as null });
    const result = await vault.overview([]);
    expect(result.arrivals?.map((a: { repo: string }) => a.repo)).toEqual(["fotoflo/groovenfill", "owner/repo"]);
    expect(notifyUser).toHaveBeenCalledWith(expect.objectContaining({ title: "🔐 A project was sent to this computer" }));
    vault.close();
  });
});
