import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { accountPut, PUT_CACHE_CONTROL, sitePut } from "./blob-site-put";
import { R2_CACHE_CONTROL } from "./r2";

const ORG = "11111111-2222-3333-4444-555555555555";
const SHA = "a".repeat(64);
const BYTES = new Uint8Array([1, 2, 3]);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// A weft.zip and an R2 in one fetch: `plan` answers the put step, `putStatus` R2's answer, `confirmed` the done step.
function fakeSite(opts: { plan?: unknown; planStatus?: number; putStatus?: number; confirmed?: string[]; doneStatus?: number; throwOn?: string } = {}) {
  return vi.fn((url: string, init?: RequestInit) => {
    if (opts.throwOn && url.includes(opts.throwOn)) return Promise.reject(new Error("offline"));
    if (init?.method === "PUT") return Promise.resolve(new Response(null, { status: opts.putStatus ?? 200 }));
    const action = (JSON.parse(init?.body as string) as { action: string }).action;
    if (action === "put") return Promise.resolve(json(opts.plan ?? { blobs: { [SHA]: { url: "https://r2.example/put" } } }, opts.planStatus));
    return Promise.resolve(json({ confirmed: opts.confirmed ?? [SHA], missing: [] }, opts.doneStatus));
  });
}

const put = (fetchImpl: ReturnType<typeof fakeSite>, headers: Record<string, string> | null = { authorization: "Bearer t" }) =>
  sitePut({ endpoint: (org) => `https://weft.example/api/blobs/${org}`, headers: () => Promise.resolve(headers), fetchImpl: fetchImpl as unknown as typeof fetch });

describe("sitePut", () => {
  it("plans, PUTs create-only to R2, then confirms", async () => {
    const f = fakeSite();
    expect(await put(f)(ORG, SHA, BYTES, "image/png")).toBe(true);
    expect(f.mock.calls.map((c) => [c[0], c[1]?.method])).toEqual([
      [`https://weft.example/api/blobs/${ORG}`, "POST"],
      ["https://r2.example/put", "PUT"],
      [`https://weft.example/api/blobs/${ORG}`, "POST"],
    ]);
    expect(f.mock.calls[1]?.[1]?.headers).toEqual({ "if-none-match": "*", "content-type": "image/png", "cache-control": PUT_CACHE_CONTROL });
    expect(f.mock.calls[0]?.[1]?.headers).toMatchObject({ authorization: "Bearer t" });
  });

  it("skips the PUT when R2 has it, and treats R2's 412 as there", async () => {
    const have = fakeSite({ plan: { blobs: { [SHA]: { have: true } } } });
    expect(await put(have)(ORG, SHA, BYTES, "image/png")).toBe(true);
    expect(have).toHaveBeenCalledTimes(1);
    expect(await put(fakeSite({ putStatus: 412 }))(ORG, SHA, BYTES, "image/png")).toBe(true);
  });

  it("answers false so the caller falls back to Supabase", async () => {
    expect(await put(fakeSite(), null)(ORG, SHA, BYTES, "x")).toBe(false);
    expect(await put(fakeSite({ planStatus: 503 }))(ORG, SHA, BYTES, "x")).toBe(false);
    expect(await put(fakeSite({ plan: { blobs: {} } }))(ORG, SHA, BYTES, "x")).toBe(false);
    expect(await put(fakeSite({ putStatus: 403 }))(ORG, SHA, BYTES, "x")).toBe(false);
    expect(await put(fakeSite({ doneStatus: 502 }))(ORG, SHA, BYTES, "x")).toBe(false);
    expect(await put(fakeSite({ confirmed: [] }))(ORG, SHA, BYTES, "x")).toBe(false);
    expect(await put(fakeSite({ throwOn: "r2.example" }))(ORG, SHA, BYTES, "x")).toBe(false);
  });

  it("keeps the cache header R2's own writes use", () => {
    expect(PUT_CACHE_CONTROL).toBe(R2_CACHE_CONTROL);
  });
});

describe("accountPut", () => {
  const client = (token: string | null) => ({ auth: { getSession: () => Promise.resolve({ data: { session: token ? { access_token: token } : null } }) } }) as unknown as SupabaseClient;

  it("sends the session's token to weft.zip's route", async () => {
    const f = fakeSite();
    expect(await accountPut(client("jwt"), "https://weft.example", f as unknown as typeof fetch)(ORG, SHA, BYTES, "image/png")).toBe(true);
    expect(f.mock.calls[0]?.[0]).toBe(`https://weft.example/api/blobs/${ORG}`);
    expect(f.mock.calls[0]?.[1]?.headers).toMatchObject({ authorization: "Bearer jwt" });
  });

  it("tries nothing when no one is signed in", async () => {
    const f = fakeSite();
    expect(await accountPut(client(null), "https://weft.example", f as unknown as typeof fetch)(ORG, SHA, BYTES, "x")).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
});
