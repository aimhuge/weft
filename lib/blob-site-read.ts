// A blob's bytes through weft.zip, for a Mac (docs/architecture/r2.md, "Retiring Supabase storage"). The Mac has no R2
// key, and once a blob lives only in R2 the Supabase bucket hasn't got it, so the Mac's readers (lib/blob-store.ts
// fetchBlob, lib/blob-read.ts readBlob) ask weft.zip's blob-urls route for a URL as the signed-in account, the way the
// phone does, and fetch it. That route's membership check (blob_mirror's RLS) is the gate.
import type { SupabaseClient } from "@supabase/supabase-js";
import { BLOB_REF_PREFIX } from "./cloud-sync-types";
import { SITE } from "./site";

export type BlobSiteRead = (orgId: string, sha: string) => Promise<{ bytes: ArrayBuffer; type: string } | null>;

export function accountRead(client: SupabaseClient, site = SITE, fetchImpl: typeof fetch = fetch): BlobSiteRead {
  return async (orgId, sha) => {
    try {
      const { data } = await client.auth.getSession();
      const token = data.session?.access_token;
      if (!token) return null;
      const ref = `${BLOB_REF_PREFIX}${sha}`;
      const res = await fetchImpl(`${site}/api/web-board/${orgId}/blob-urls`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ refs: [ref] }),
      });
      if (!res.ok) return null;
      const url = ((await res.json()) as { urls?: Record<string, string> }).urls?.[ref];
      if (!url) return null;
      const file = await fetchImpl(url);
      if (!file.ok) return null;
      return { bytes: await file.arrayBuffer(), type: file.headers.get("content-type") ?? "" };
    } catch {
      return null;
    }
  };
}
