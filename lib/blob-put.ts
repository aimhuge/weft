// Uploads straight to Cloudflare R2, the server's half (docs/architecture/r2.md, "Retiring Supabase storage"). A blob
// used to go up to the Supabase bucket and get copied to R2 after; now an uploader asks weft.zip for create-only
// presigned PUTs (`plan`), sends the bytes to R2 itself (a Vercel function can't take a 50 MB body), then says it's
// done (`confirm`), and the server checks R2 has each one before it writes the blob_mirror row every reader signs
// from. A blob with a row already needs no PUT: content-addressed, the bytes are the same.
//
// The caller has checked the uploader may write to the workspace (membership, or a worker's key): the presigned URL
// is the only check R2 makes, and it can only create, never replace (lib/r2.ts presignCreate).
import type { SupabaseClient } from "@supabase/supabase-js";
import { presignCreate, r2Head, r2Key, type R2Config } from "./r2";

export const SHA_RE = /^[0-9a-f]{64}$/;
/** Shas one request may name. */
export const MAX_PUTS = 100;

export type PutPlan = Record<string, { have: true } | { url: string }>;

export interface PutBlob {
  sha: string;
  type?: string;
}

type Service = Pick<SupabaseClient, "from">;

/** The valid, distinct shas of a request body's `blobs`, at most MAX_PUTS, with a short type for each. */
export function putBlobs(body: unknown): PutBlob[] {
  const list = (body as { blobs?: unknown } | null)?.blobs;
  if (!Array.isArray(list)) return [];
  const seen = new Map<string, PutBlob>();
  for (const b of list as ({ sha?: unknown; type?: unknown } | null)[]) {
    if (typeof b?.sha !== "string" || !SHA_RE.test(b.sha) || seen.has(b.sha)) continue;
    seen.set(b.sha, { sha: b.sha, type: typeof b.type === "string" ? b.type.slice(0, 120) : undefined });
  }
  return [...seen.values()].slice(0, MAX_PUTS);
}

async function known(service: Service, orgId: string, shas: string[]): Promise<Set<string>> {
  if (!shas.length) return new Set();
  const { data, error } = await service.from("blob_mirror").select("sha").eq("org_id", orgId).in("sha", shas);
  if (error) throw new Error(`blob_mirror: ${error.message}`);
  return new Set((data as { sha: string }[] | null)?.map((r) => r.sha) ?? []);
}

/** For each sha: `have` when R2 already holds it, else a create-only presigned PUT. */
export async function planPuts(service: Service, r2: R2Config, orgId: string, blobs: PutBlob[], now = Date.now()): Promise<PutPlan> {
  const have = await known(service, orgId, blobs.map((b) => b.sha));
  const plan: PutPlan = {};
  for (const { sha } of blobs) plan[sha] = have.has(sha) ? { have: true } : { url: presignCreate(r2, r2Key(orgId, sha), now) };
  return plan;
}

/** Records the uploads R2 really holds; the rest come back in `missing`, for the uploader to fall back on. */
export async function confirmPuts(service: Service, r2: R2Config, orgId: string, blobs: PutBlob[], fetchImpl?: typeof fetch): Promise<{ confirmed: string[]; missing: string[] }> {
  const heads = await Promise.all(blobs.map(async (b) => ({ b, head: await r2Head(r2, r2Key(orgId, b.sha), fetchImpl).catch(() => null) })));
  const found = heads.filter((h) => h.head && h.head.bytes >= 0);
  if (found.length) {
    const rows = found.map(({ b, head }) => ({ org_id: orgId, sha: b.sha, bytes: head?.bytes ?? 0, content_type: b.type ?? null, created_at: new Date().toISOString() }));
    const { error } = await service.from("blob_mirror").upsert(rows, { onConflict: "org_id,sha", ignoreDuplicates: true });
    if (error) throw new Error(`blob_mirror: ${error.message}`);
  }
  const confirmed = new Set(found.map((h) => h.b.sha));
  return { confirmed: [...confirmed], missing: blobs.map((b) => b.sha).filter((s) => !confirmed.has(s)) };
}
