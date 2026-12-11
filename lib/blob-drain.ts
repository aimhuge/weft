// The drain: removes from the Supabase bucket every weft-blobs object that Cloudflare R2 verifiably holds, so R2 is
// where blobs live and Supabase Storage stops counting against its 1 GB (docs/architecture/r2.md, "Retiring Supabase
// storage"). Verified means R2 answers a HEAD for the same key with the same size Supabase has; anything else is
// skipped and left where it is. blob_mirror's row stays: it's the catalog readers sign R2 URLs from.
//
// What blob_drain_candidates() leaves out stays in Supabase on purpose: a live mini app's page and small non-media
// blobs from the last week, which installed desktop builds from before this change still download from Supabase
// directly (lib/blob-store.ts fetchBlob, the worker board's page reads). Host results (`<org>/results/`) aren't
// candidates either; they expire on their own (lib/host-result-sweep.ts).
//
// Callers: the daily cron after the mirror (app/api/cron/r2-mirror) and `pnpm blobs:drain` (scripts/blob-drain.ts),
// which runs it dry first.
import type { SupabaseClient } from "@supabase/supabase-js";
import { BLOB_BUCKET } from "./cloud-sync-types";
import { r2Head, r2Key, type R2Config } from "./r2";

export interface DrainCandidate {
  org_id: string;
  sha: string;
  bytes: number;
  mirrored_bytes: number;
}

export interface DrainResult {
  /** Objects R2 holds at the same size: removed from Supabase, or (dry) would be. */
  verified: number;
  verifiedBytes: number;
  removed: number;
  removedBytes: number;
  /** Left in Supabase: R2 hasn't got it, or has a different size. */
  skipped: string[];
  failed: string[];
  /** True when the run stopped with candidates left (the time budget). */
  more: boolean;
}

export interface DrainOptions {
  /** Remove nothing, only verify and count (default false). */
  dry?: boolean;
  /** Small non-media blobs younger than this stay in Supabase for old desktop builds (default 7). */
  keepDays?: number;
  /** Candidates per page (default 500). */
  batch?: number;
  /** HEADs in flight at once (default 16). */
  concurrency?: number;
  /** Stop starting new pages after this many ms (default 240 s, inside Vercel's 300 s). */
  budgetMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

type Service = Pick<SupabaseClient, "rpc" | "storage">;

// Postgres bigints come back from PostgREST as strings, so the sizes are read as either.
type RawCandidate = Omit<DrainCandidate, "bytes" | "mirrored_bytes"> & { bytes: number | string; mirrored_bytes: number | string };

const REMOVE_CHUNK = 100;

async function page(service: Service, batch: number, keepDays: number, after: DrainCandidate | null): Promise<DrainCandidate[]> {
  const args = { max_rows: batch, keep_days: keepDays, after_org: after?.org_id ?? null, after_sha: after?.sha ?? null };
  const result: { data: unknown; error: { message: string } | null } = await service.rpc("blob_drain_candidates", args);
  if (result.error) throw new Error(`blob_drain_candidates: ${result.error.message}`);
  return Array.isArray(result.data) ? (result.data as RawCandidate[]).map((r) => ({ ...r, bytes: Number(r.bytes), mirrored_bytes: Number(r.mirrored_bytes) })) : [];
}

// Runs `work` over `items`, `limit` at a time.
async function pool<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (let i = next++; i < items.length; i = next++) await work(items[i] as T);
  });
  await Promise.all(lanes);
}

/** The candidates R2 holds at Supabase's size; the rest go in `skipped` or `failed`. */
async function verify(r2: R2Config, rows: DrainCandidate[], result: DrainResult, opts: DrainOptions): Promise<DrainCandidate[]> {
  const ok: DrainCandidate[] = [];
  await pool(rows, opts.concurrency ?? 16, async (row) => {
    const key = r2Key(row.org_id, row.sha);
    try {
      const head = await r2Head(r2, key, opts.fetchImpl);
      if (!head) result.skipped.push(`${key}: not in R2`);
      else if (head.bytes !== row.bytes) result.skipped.push(`${key}: R2 has ${head.bytes} bytes, Supabase ${row.bytes}`);
      else ok.push(row);
    } catch (err) {
      result.failed.push((err as Error).message);
    }
  });
  return ok;
}

async function remove(service: Service, rows: DrainCandidate[], result: DrainResult): Promise<void> {
  const bucket = service.storage.from(BLOB_BUCKET);
  for (let i = 0; i < rows.length; i += REMOVE_CHUNK) {
    const chunk = rows.slice(i, i + REMOVE_CHUNK);
    const { error } = await bucket.remove(chunk.map((r) => r2Key(r.org_id, r.sha)));
    if (error) {
      result.failed.push(`remove: ${error.message}`);
      continue;
    }
    result.removed += chunk.length;
    result.removedBytes += chunk.reduce((n, r) => n + r.bytes, 0);
  }
}

/** Walks every candidate once, verifies each against R2 and (unless dry) removes the verified ones from Supabase. */
export async function drainMirrored(service: Service, r2: R2Config, opts: DrainOptions = {}): Promise<DrainResult> {
  const now = opts.now ?? Date.now;
  const deadline = now() + (opts.budgetMs ?? 240_000);
  const result: DrainResult = { verified: 0, verifiedBytes: 0, removed: 0, removedBytes: 0, skipped: [], failed: [], more: false };
  let after: DrainCandidate | null = null;
  while (now() < deadline) {
    const rows = await page(service, opts.batch ?? 500, opts.keepDays ?? 7, after);
    if (!rows.length) return result;
    // Keyset paging: removed rows drop out of the next page anyway, and skipped ones are stepped past.
    after = rows[rows.length - 1] as DrainCandidate;
    const failedBefore = result.failed.length;
    const ok = await verify(r2, rows, result, opts);
    result.verified += ok.length;
    result.verifiedBytes += ok.reduce((n, r) => n + r.bytes, 0);
    if (!opts.dry) await remove(service, ok, result);
    // A page where nothing verified and something failed means R2 or Supabase is down: stop, the next run retries.
    if (!ok.length && result.failed.length > failedBefore) break;
  }
  result.more = (await page(service, 1, opts.keepDays ?? 7, after)).length > 0;
  return result;
}
