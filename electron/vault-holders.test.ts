import { describe, expect, it, vi } from "vitest";
import { listHolders } from "./vault-holders.cjs";

// The server's answer for public.vault_holders: one row per computer holding (or waiting for) the vault's key.
// The stand-in answers with whatever it was given, so a test can hand back a refusal, a non-array or a
// row the server would never send.
function fakeDb(result: { data?: unknown; error?: { message: string } | null } = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const rpc = vi.fn((name: string, args: Record<string, unknown>) => {
    calls.push({ name, args });
    return Promise.resolve({ data: result.data ?? null, error: result.error ?? null, status: result.error ? 403 : 200 });
  });
  return { db: { rpc }, rpc, calls };
}

describe("listHolders", () => {
  it("answers nothing without a client or a vault", async () => {
    const { db, calls } = fakeDb({ data: [{ device_id: "d1", state: "has" }] });
    expect(await listHolders({ db: null as never, vaultId: "v1" })).toEqual([]);
    expect(await listHolders({ db: undefined as never, vaultId: "v1" })).toEqual([]);
    expect(await listHolders({ db, vaultId: "" })).toEqual([]);
    expect(await listHolders({ db, vaultId: undefined as never })).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("asks the server for this vault's holders and maps what it says", async () => {
    const { db, calls } = fakeDb({
      data: [
        { device_id: "d1", device_name: "MacBook Air", platform: "darwin", person: "Ana", mine: false, state: "has", at: "2026-12-13T18:24:00Z", granted_by: "Weft on studio.local" },
        { device_id: "d2", device_name: "Mac mini", platform: "darwin", person: "Alex", mine: true, state: "sent", at: "2026-12-12T09:00:00Z", granted_by: "Weft on studio.local" },
      ],
    });
    expect(await listHolders({ db, vaultId: "v1" })).toEqual([
      { id: "d1", name: "MacBook Air", platform: "darwin", person: "Ana", mine: false, state: "has", at: "2026-12-13T18:24:00Z", grantedBy: "Weft on studio.local" },
      { id: "d2", name: "Mac mini", platform: "darwin", person: "Alex", mine: true, state: "sent", at: "2026-12-12T09:00:00Z", grantedBy: "Weft on studio.local" },
    ]);
    expect(calls).toEqual([{ name: "vault_holders", args: { p_vault_id: "v1" } }]);
  });

  it("names a computer the server didn't name, and leaves the empty parts empty", async () => {
    const { db } = fakeDb({ data: [{ device_id: "d1", state: "has" }] });
    expect(await listHolders({ db, vaultId: "v1" })).toEqual([
      { id: "d1", name: "A computer", platform: null, person: "", mine: false, state: "has", at: null, grantedBy: null },
    ]);
  });

  it("keeps a row whose parts are empty, and drops one it can't place", async () => {
    const { db } = fakeDb({
      data: [
        // No device to name: the row can't be shown, so it goes.
        { device_id: null, device_name: "Ghost", state: "has" },
        { device_name: "Nameless", state: "has" },
        // A state the board has no words for: also dropped.
        { device_id: "d3", device_name: "Odd", state: "unknown" },
        { device_id: "d4", device_name: "Odd", state: null },
        { device_id: "d5", device_name: "Odd" },
        // A real row, kept.
        { device_id: "d6", device_name: "Keeper", state: "removed", at: "2026-12-13T18:24:00Z", granted_by: null },
      ],
    });
    expect(await listHolders({ db, vaultId: "v1" })).toEqual([
      { id: "d6", name: "Keeper", platform: null, person: "", mine: false, state: "removed", at: "2026-12-13T18:24:00Z", grantedBy: null },
    ]);
  });

  it("keeps every state the board knows", async () => {
    const states = ["has", "sent", "asked", "removed"];
    const { db } = fakeDb({ data: states.map((state, i) => ({ device_id: `d${i}`, device_name: `C${i}`, state })) });
    expect((await listHolders({ db, vaultId: "v1" })).map((h) => h.state)).toEqual(states);
  });

  it("answers nothing when the server's answer isn't a list", async () => {
    // An object whose values are rows still isn't a list: nothing is shown.
    const row = { device_id: "d1", device_name: "MacBook Air", state: "has" };
    for (const data of [null, undefined, "rows", { rows: [] }, { a: row }, 42, true]) {
      const { db } = fakeDb({ data });
      expect(await listHolders({ db, vaultId: "v1" })).toEqual([]);
    }
  });

  it("says so when the server refuses", async () => {
    const { db } = fakeDb({ error: { message: "permission denied" } });
    await expect(listHolders({ db, vaultId: "v1" })).rejects.toThrow(/Couldn't read who has this vault/);
    await expect(listHolders({ db, vaultId: "v1" })).rejects.toThrow(/permission denied/);
  });
});
