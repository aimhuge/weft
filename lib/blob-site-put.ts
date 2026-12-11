// Uploads straight to Cloudflare R2, the uploader's half (docs/architecture/r2.md, "Retiring Supabase storage"): ask
// weft.zip for a create-only presigned PUT (lib/blob-put.ts), send the bytes to R2, then ask weft.zip to confirm and
// record it. Answers false on anything short of a confirmed blob, and the caller then uploads to the Supabase bucket
// the way it always has, so a weft.zip without the route (or R2) changes nothing.
//
// Two routes speak the same body: /api/blobs/[orgId] for a signed-in account (the Mac's blob store, `accountPut`) and
// /api/worker-blob for a Weft Worker's key (lib/worker-blobs.ts). Isomorphic: no node: imports.
import type { SupabaseClient } from "@supabase/supabase-js";
import { accountRead, type BlobSiteRead } from "./blob-site-read";
import { SITE } from "./site";

/** Puts one blob in R2; true when weft.zip confirmed R2 has it (or already had it). */
export type BlobPut = (orgId: string, sha: string, bytes: Uint8Array, type: string) => Promise<boolean>;

// What lib/r2.ts writes as R2_CACHE_CONTROL; repeated here so a browser bundle needn't pull node:crypto.
export const PUT_CACHE_CONTROL = "private, max-age=31536000, immutable";

export interface SitePutOptions {
  /** The route for a workspace. */
  endpoint: (orgId: string) => string;
  /** The auth headers, or null when there's no one signed in (then nothing is tried). */
  headers: () => Promise<Record<string, string> | null>;
  fetchImpl?: typeof fetch;
}

type Plan = { blobs?: Record<string, { have?: boolean; url?: string }> };

export function sitePut(opts: SitePutOptions): BlobPut {
  const fetcher = opts.fetchImpl ?? fetch;
  return async (orgId, sha, bytes, type) => {
    try {
      const auth = await opts.headers();
      if (!auth) return false;
      const post = (action: "put" | "done") =>
        fetcher(opts.endpoint(orgId), { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ action, blobs: [{ sha, type }] }) });
      const planned = await post("put");
      if (!planned.ok) return false;
      const step = ((await planned.json()) as Plan).blobs?.[sha];
      if (step?.have) return true;
      if (!step?.url) return false;
      const sent = await fetcher(step.url, { method: "PUT", headers: { "if-none-match": "*", "content-type": type, "cache-control": PUT_CACHE_CONTROL }, body: bytes as BodyInit });
      // 412: R2 already has this key, the same bytes by content address; confirm records it all the same.
      if (!sent.ok && sent.status !== 412) return false;
      const done = await post("done");
      if (!done.ok) return false;
      return ((await done.json()) as { confirmed?: string[] }).confirmed?.includes(sha) === true;
    } catch {
      return false;
    }
  };
}

/** The signed-in account's put, through weft.zip with its access token as a bearer. */
export function accountPut(client: SupabaseClient, site = SITE, fetchImpl?: typeof fetch): BlobPut {
  return sitePut({
    endpoint: (orgId) => `${site}/api/blobs/${orgId}`,
    headers: async () => {
      const { data } = await client.auth.getSession();
      const token = data.session?.access_token;
      return token ? { authorization: `Bearer ${token}` } : null;
    },
    fetchImpl,
  });
}

/** A Mac blob store's way to R2: puts and reads through weft.zip as the signed-in account. */
export function siteBlobs(client: SupabaseClient): { put: BlobPut; read: BlobSiteRead } {
  return { put: accountPut(client), read: accountRead(client) };
}
