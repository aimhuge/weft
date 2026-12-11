import { describe, expect, it, vi } from "vitest";
import { drainMirrored, type DrainCandidate } from "./blob-drain";
import type { R2Config } from "./r2";

const ORG = "11111111-2222-3333-4444-555555555555";
const R2: R2Config = { accountId: "0123456789abcdef0123456789abcdef", accessKeyId: "k", secretAccessKey: "s", bucket: "weft-blobs" };
const row = (c: string, bytes = 10): DrainCandidate => ({ org_id: ORG, sha: c.repeat(64), bytes, mirrored_bytes: bytes });

// A service over an in-memory bucket: blob_drain_candidates pages the objects still there by (org, sha) after the key.
function fakeService(objects: DrainCandidate[], opts: { removeError?: boolean; rpcError?: boolean } = {}) {
  const bucket = new Map(objects.map((o) => [`${o.org_id}/${o.sha}`, o]));
  const removed: string[] = [];
  const rpc = vi.fn((_name: string, args: { max_rows: number; after_org: string | null; after_sha: string | null }) => {
    if (opts.rpcError) return Promise.resolve({ data: null, error: { message: "denied" } });
    const after = args.after_org ? `${args.after_org}/${args.after_sha}` : "";
    const rows = [...bucket.entries()].filter(([k]) => k > after).sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v);
    return Promise.resolve({ data: rows.slice(0, args.max_rows), error: null });
  });
  const remove = vi.fn((paths: string[]) => {
    if (opts.removeError) return Promise.resolve({ error: { message: "restricted" } });
    for (const p of paths) {
      bucket.delete(p);
      removed.push(p);
    }
    return Promise.resolve({ error: null });
  });
  const service = { rpc, storage: { from: () => ({ remove }) } };
  return { service: service as unknown as Parameters<typeof drainMirrored>[0], removed, bucket, rpc };
}

// R2 holds `sizes[sha]` bytes for a key, 404 for one it hasn't got; `down` makes every HEAD fail.
function r2(sizes: Record<string, number>, down = false) {
  return vi.fn((url: string) => {
    if (down) return Promise.resolve(new Response(null, { status: 503 }));
    const sha = url.split("/").pop() as string;
    const size = sizes[sha];
    return Promise.resolve(size === undefined ? new Response(null, { status: 404 }) : new Response(null, { status: 200, headers: { "content-length": String(size) } }));
  });
}

describe("drainMirrored", () => {
  it("removes what R2 holds at the same size and skips the rest", async () => {
    const objs = [row("a"), row("b"), row("c")];
    const { service, removed } = fakeService(objs);
    const fetchImpl = r2({ ["a".repeat(64)]: 10, ["b".repeat(64)]: 9 });
    const res = await drainMirrored(service, R2, { fetchImpl: fetchImpl as unknown as typeof fetch, batch: 2 });
    expect(removed).toEqual([`${ORG}/${"a".repeat(64)}`]);
    expect(res).toMatchObject({ verified: 1, verifiedBytes: 10, removed: 1, removedBytes: 10, failed: [], more: false });
    expect(res.skipped).toEqual([`${ORG}/${"b".repeat(64)}: R2 has 9 bytes, Supabase 10`, `${ORG}/${"c".repeat(64)}: not in R2`]);
  });

  it("only counts on a dry run, walking every page", async () => {
    const objs = ["a", "b", "c", "d", "e"].map((c) => row(c));
    const { service, removed, rpc } = fakeService(objs);
    const sizes = Object.fromEntries(objs.map((o) => [o.sha, 10]));
    const res = await drainMirrored(service, R2, { dry: true, batch: 2, fetchImpl: r2(sizes) as unknown as typeof fetch });
    expect(removed).toEqual([]);
    expect(res).toMatchObject({ verified: 5, verifiedBytes: 50, removed: 0 });
    expect(rpc.mock.calls.length).toBe(4);
  });

  it("stops when R2 is down instead of walking everything", async () => {
    const objs = ["a", "b", "c", "d"].map((c) => row(c));
    const { service, removed } = fakeService(objs);
    const res = await drainMirrored(service, R2, { batch: 2, fetchImpl: r2({}, true) as unknown as typeof fetch });
    expect(removed).toEqual([]);
    expect(res.failed).toHaveLength(2);
    expect(res.more).toBe(true);
  });

  it("reports a failed remove and keeps going", async () => {
    const { service } = fakeService([row("a")], { removeError: true });
    const res = await drainMirrored(service, R2, { fetchImpl: r2({ ["a".repeat(64)]: 10 }) as unknown as typeof fetch });
    expect(res).toMatchObject({ verified: 1, removed: 0, failed: ["remove: restricted"] });
  });

  it("stops at the time budget and says there's more", async () => {
    const { service } = fakeService([row("a"), row("b")]);
    let t = 0;
    const res = await drainMirrored(service, R2, { batch: 1, budgetMs: 2, now: () => t++, fetchImpl: r2({ ["a".repeat(64)]: 10, ["b".repeat(64)]: 10 }) as unknown as typeof fetch });
    expect(res.removed).toBe(1);
    expect(res.more).toBe(true);
  });

  it("throws when the candidates can't be read", async () => {
    const { service } = fakeService([], { rpcError: true });
    await expect(drainMirrored(service, R2)).rejects.toThrow("blob_drain_candidates: denied");
  });

  it("returns at once when nothing is left", async () => {
    const { service } = fakeService([]);
    expect(await drainMirrored(service, R2, { fetchImpl: r2({}) as unknown as typeof fetch })).toMatchObject({ verified: 0, more: false });
  });

  it("reads numeric strings from PostgREST as numbers", async () => {
    const { service } = fakeService([{ ...row("a"), bytes: "10" as unknown as number }]);
    const res = await drainMirrored(service, R2, { dry: true, fetchImpl: r2({ ["a".repeat(64)]: 10 }) as unknown as typeof fetch });
    expect(res.verified).toBe(1);
  });

  it("handles a non-array answer as empty", async () => {
    const service = { rpc: () => Promise.resolve({ data: null, error: null }), storage: { from: () => ({}) } } as unknown as Parameters<typeof drainMirrored>[0];
    expect((await drainMirrored(service, R2)).verified).toBe(0);
  });
});
