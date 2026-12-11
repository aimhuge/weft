// `pnpm blobs:drain` (dry: verifies and counts, removes nothing) and `pnpm blobs:drain:apply`: first copies to R2
// whatever isn't there yet (lib/r2-mirror.ts), then removes from the Supabase bucket every object R2 holds at the
// same size (lib/blob-drain.ts). The one-time move off Supabase Storage; the daily cron keeps it drained after.
// docs/architecture/r2.md, "Retiring Supabase storage".
//
// Needs SUPABASE_SECRET_KEY and the R2_* values, so run it through the vault, never with keys in a shell:
// mcp__secrets__run("pnpm blobs:drain", [SUPABASE_SECRET_KEY, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET]).
import { createClient } from "@supabase/supabase-js";
import { drainMirrored } from "../lib/blob-drain";
import { r2Config } from "../lib/r2";
import { mirrorPending } from "../lib/r2-mirror";
import { SUPABASE_URL } from "../lib/supabase-project";

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

async function main() {
  const apply = process.argv.includes("--apply");
  const key = process.env.SUPABASE_SECRET_KEY;
  const r2 = r2Config();
  if (!key || !r2) {
    console.error("Needs SUPABASE_SECRET_KEY and R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (R2_BUCKET defaults to weft-blobs).");
    process.exit(1);
  }
  const service = createClient(SUPABASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false } });
  if (process.argv.includes("--probe")) {
    // Which of Supabase's APIs answer: a restricted project refuses REST first.
    const listed = await service.storage.from("weft-blobs").list("", { limit: 1 });
    console.log(`storage list: ${listed.error ? listed.error.message : "ok"}`);
    const removed = await service.storage.from("weft-blobs").remove(["00000000-0000-0000-0000-000000000000/probe"]);
    console.log(`storage remove (a key that doesn't exist): ${removed.error ? removed.error.message : "ok"}`);
    const rpc = await service.rpc("blob_mirror_stats");
    console.log(`rpc: ${rpc.error ? rpc.error.message : "ok"}`);
    return;
  }
  if (apply) {
    const copied = await mirrorPending(service, r2, { budgetMs: 120_000, concurrency: 12 });
    console.log(`mirror: copied ${copied.copied} (${mb(copied.bytes)})${copied.failed.length ? `, ${copied.failed.length} failed: ${copied.failed[0]}` : ""}`);
  }
  const res = await drainMirrored(service, r2, { dry: !apply, budgetMs: 1_800_000 });
  console.log(`${apply ? "drained" : "dry run"}: ${res.verified} verified in R2 (${mb(res.verifiedBytes)}), ${res.removed} removed from Supabase (${mb(res.removedBytes)})`);
  console.log(`skipped ${res.skipped.length}${res.skipped.length ? `: ${res.skipped.slice(0, 5).join("; ")}` : ""}`);
  if (res.failed.length) console.log(`failed ${res.failed.length}: ${res.failed.slice(0, 5).join("; ")}`);
  const stats: { data: unknown } = await service.rpc("blob_mirror_stats");
  console.log(JSON.stringify(stats.data));
}

void main();
