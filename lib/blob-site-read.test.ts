import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { accountRead } from "./blob-site-read";

const ORG = "11111111-2222-3333-4444-555555555555";
const SHA = "b".repeat(64);
const REF = `blob:sha256:${SHA}`;
const client = (token: string | null) => ({ auth: { getSession: () => Promise.resolve({ data: { session: token ? { access_token: token } : null } }) } }) as unknown as SupabaseClient;

function site(opts: { urls?: Record<string, string>; status?: number; fileStatus?: number; reject?: boolean } = {}) {
  return vi.fn<(url: string, init?: RequestInit) => Promise<Response>>((url) => {
    if (opts.reject) return Promise.reject(new Error("offline"));
    if (url.endsWith("/blob-urls")) return Promise.resolve(new Response(JSON.stringify({ urls: opts.urls ?? { [REF]: "https://r2.example/get" } }), { status: opts.status ?? 200 }));
    return Promise.resolve(new Response("bytes", { status: opts.fileStatus ?? 200, headers: { "content-type": "image/png" } }));
  });
}

describe("accountRead", () => {
  it("asks weft.zip for a URL as the account and fetches it", async () => {
    const f = site();
    const got = await accountRead(client("jwt"), "https://weft.example", f as unknown as typeof fetch)(ORG, SHA);
    expect(new TextDecoder().decode(got?.bytes)).toBe("bytes");
    expect(got?.type).toBe("image/png");
    expect(f.mock.calls[0]?.[0]).toBe(`https://weft.example/api/web-board/${ORG}/blob-urls`);
    expect(f.mock.calls[0]?.[1]).toMatchObject({ method: "POST", body: JSON.stringify({ refs: [REF] }), headers: { authorization: "Bearer jwt" } });
  });

  it("answers null when it can't", async () => {
    const read = (f: ReturnType<typeof site>, token: string | null = "jwt") => accountRead(client(token), "https://weft.example", f as unknown as typeof fetch)(ORG, SHA);
    expect(await read(site(), null)).toBeNull();
    expect(await read(site({ status: 401 }))).toBeNull();
    expect(await read(site({ urls: {} }))).toBeNull();
    expect(await read(site({ fileStatus: 404 }))).toBeNull();
    expect(await read(site({ reject: true }))).toBeNull();
  });

  it("reports no type as empty", async () => {
    const f = vi.fn((url: string) => Promise.resolve(url.endsWith("/blob-urls") ? new Response(JSON.stringify({ urls: { [REF]: "u" } })) : new Response(new Uint8Array([1]))));
    expect((await accountRead(client("jwt"), "https://weft.example", f as unknown as typeof fetch)(ORG, SHA))?.type).toBe("");
  });
});
