import { describe, expect, it, vi } from "vitest";
import { confirmPuts, MAX_PUTS, planPuts, putBlobs } from "./blob-put";
import type { R2Config } from "./r2";

const ORG = "11111111-2222-3333-4444-555555555555";
const R2: R2Config = { accountId: "0123456789abcdef0123456789abcdef", accessKeyId: "k", secretAccessKey: "s", bucket: "weft-blobs" };
const sha = (c: string) => c.repeat(64);

function fakeService(have: string[], opts: { selectError?: boolean; upsertError?: boolean } = {}) {
  const upsert = vi.fn(() => Promise.resolve({ error: opts.upsertError ? { message: "denied" } : null }));
  const service = {
    from: () => ({
      select: () => ({ eq: () => ({ in: (_c: string, shas: string[]) => Promise.resolve(opts.selectError ? { data: null, error: { message: "down" } } : { data: shas.filter((s) => have.includes(s)).map((s) => ({ sha: s })), error: null }) }) }),
      upsert,
    }),
  };
  return { service: service as unknown as Parameters<typeof planPuts>[0], upsert };
}

describe("putBlobs", () => {
  it("keeps valid distinct shas, clips types and the count", () => {
    expect(putBlobs({ blobs: [{ sha: sha("a"), type: "image/png" }, { sha: sha("a") }, { sha: "nope" }, null, { sha: sha("b"), type: 3 }] })).toEqual([
      { sha: sha("a"), type: "image/png" },
      { sha: sha("b"), type: undefined },
    ]);
    expect(putBlobs({ blobs: Array.from({ length: 150 }, (_, i) => ({ sha: i.toString(16).padStart(64, "0") })) })).toHaveLength(MAX_PUTS);
    expect(putBlobs(null)).toEqual([]);
    expect(putBlobs({ blobs: "x" })).toEqual([]);
  });
});

describe("planPuts", () => {
  it("answers have for a blob R2 holds and a create-only PUT for the rest", async () => {
    const { service } = fakeService([sha("a")]);
    const plan = await planPuts(service, R2, ORG, [{ sha: sha("a") }, { sha: sha("b") }], Date.UTC(2026, 11, 10));
    expect(plan[sha("a")]).toEqual({ have: true });
    const url = new URL((plan[sha("b")] as { url: string }).url);
    expect(url.pathname).toBe(`/weft-blobs/${ORG}/${sha("b")}`);
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host;if-none-match");
  });

  it("throws when blob_mirror can't be read, and asks nothing for no blobs", async () => {
    await expect(planPuts(fakeService([], { selectError: true }).service, R2, ORG, [{ sha: sha("a") }])).rejects.toThrow("blob_mirror: down");
    expect(await planPuts(fakeService([], { selectError: true }).service, R2, ORG, [])).toEqual({});
  });
});

describe("confirmPuts", () => {
  const head = (sizes: Record<string, number | "down">) =>
    vi.fn((url: string) => {
      const size = sizes[url.split("/").pop() as string];
      if (size === "down") return Promise.reject(new Error("offline"));
      return Promise.resolve(size === undefined ? new Response(null, { status: 404 }) : new Response(null, { status: 200, headers: { "content-length": String(size) } }));
    }) as unknown as typeof fetch;

  it("records what R2 holds and names the rest missing", async () => {
    const { service, upsert } = fakeService([]);
    const res = await confirmPuts(service, R2, ORG, [{ sha: sha("a"), type: "video/mp4" }, { sha: sha("b") }, { sha: sha("c") }], head({ [sha("a")]: 42, [sha("c")]: "down" }));
    expect(res).toEqual({ confirmed: [sha("a")], missing: [sha("b"), sha("c")] });
    expect(upsert).toHaveBeenCalledWith([expect.objectContaining({ org_id: ORG, sha: sha("a"), bytes: 42, content_type: "video/mp4" })], { onConflict: "org_id,sha", ignoreDuplicates: true });
  });

  it("writes nothing when nothing arrived, and throws when the row can't be written", async () => {
    const { service, upsert } = fakeService([]);
    expect(await confirmPuts(service, R2, ORG, [{ sha: sha("a") }], head({}))).toEqual({ confirmed: [], missing: [sha("a")] });
    expect(upsert).not.toHaveBeenCalled();
    await expect(confirmPuts(fakeService([], { upsertError: true }).service, R2, ORG, [{ sha: sha("a") }], head({ [sha("a")]: 1 }))).rejects.toThrow("blob_mirror: denied");
  });
});
