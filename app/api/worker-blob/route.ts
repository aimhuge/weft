// POST /api/worker-blob — how a Weft Worker gets a page or image into weft-blobs (lib/worker-blobs.ts). It has a
// wwk_ key and no Supabase session, so it can't write to the bucket as a member. It sends its key as a bearer and the
// sha it's about to upload; this checks sha256(key) against cloud_workers.key_hash and answers a signed upload URL
// for <the worker's own org>/<sha>, which the worker PUTs to directly: a Vercel function can't take a 50 MB body.
// The bucket is written with no overwrite, so a blob that's there stays as it is. Served on weft.zip, not behind
// lib/guard.ts: the key is the gate, and with no service key on a desktop server this answers 503.
//
// `result: true` signs an upload under <org>/results/<sha> instead, for a host verb's answer too big for its command's
// row (lib/host-result.ts); `sweep: true` removes the workspace's results over a day old (the worker asks hourly).
//
// `read: true` goes the other way, for a file you pasted on your Mac into a worker card's reply (lib/attachment-transfer.ts):
// a signed download URL, but only for a sha that a command still open for this worker lists in its attachments. The
// key alone reads nothing else in the workspace's blobs.
//
// `action: "put"` / `"done"` with `blobs` is the R2 way in (lib/blob-put.ts, the body lib/blob-site-put.ts sends): a
// create-only presigned PUT straight into R2, then a check that it arrived and its blob_mirror row. A worker tries it
// first and falls back to the signed Supabase upload above (docs/architecture/r2.md, "Retiring Supabase storage").
import { createHash } from "node:crypto";
import { NO_STORE } from "@/lib/app-share-reply";
import { confirmPuts, planPuts, putBlobs } from "@/lib/blob-put";
import { BLOB_BUCKET } from "@/lib/cloud-sync-types";
import { RESULTS, sweepResults } from "@/lib/host-result-sweep";
import { presignGet, r2Config, r2Head, r2Key } from "@/lib/r2";
import { serviceClient } from "@/lib/web-session";
import { workerDevice } from "@/lib/worker-commands";

// Long enough to fetch 25 MB on a slow line, short enough that a URL in a log is soon dead.
const READ_SECONDS = 120;
const SHA_RE = /^[0-9a-f]{64}$/;
const KEY_RE = /^Bearer (wwk_[0-9a-f]{64})$/;

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

type Body = { sha?: unknown; read?: unknown; result?: unknown; sweep?: unknown; action?: unknown };

// What's wrong with the request's naming of its blob(s), or null when it's well formed.
function badRequest(body: Body, put: boolean): string | null {
  if (put) return putBlobs(body).length ? null : "Name the blobs by their sha256.";
  if (body.sweep === true) return null;
  return typeof body.sha === "string" && SHA_RE.test(body.sha) ? null : "Name the blob by its sha256.";
}

export async function POST(req: Request) {
  const key = KEY_RE.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!key) return reply({ error: "Send this worker's key." }, 401);
  const body = (await req.json().catch(() => ({}))) as Body;
  const { sha, read, result, sweep, action } = body;
  const put = action === "put" || action === "done";
  const invalid = badRequest(body, put);
  if (invalid) return reply({ error: invalid }, 400);
  const service = serviceClient();
  if (!service) return reply({ error: "This server can't take uploads." }, 503);
  const hash = createHash("sha256").update(key).digest("hex");
  const { data: worker } = await service.from("cloud_workers").select("id, org_id").eq("key_hash", hash).eq("kind", "headless").maybeSingle<{ id: string; org_id: string }>();
  if (!worker) return reply({ error: "That key isn't a worker's." }, 401);
  if (sweep === true) return sweepWorkspace(service, worker.org_id);
  if (put) return putR2(service, worker.org_id, action === "put", putBlobs(body));
  // A host verb's result (lib/host-result.ts) goes under results/, which the R2 mirror skips and the sweep empties.
  const objectPath = result === true ? `${worker.org_id}/${RESULTS}/${String(sha)}` : `${worker.org_id}/${String(sha)}`;
  if (read === true) return signRead(service, worker, objectPath, String(sha));
  const { data, error } = await service.storage.from(BLOB_BUCKET).createSignedUploadUrl(objectPath);
  if (error && /exists|duplicate/i.test(error.message)) return reply({ exists: true });
  if (error) return reply({ error: error.message }, 502);
  return reply({ path: data.path, token: data.token });
}

type Service = NonNullable<ReturnType<typeof serviceClient>>;

// The R2 way in: plan create-only PUTs, or confirm the ones sent. 503 with R2 off, so the worker falls back.
async function putR2(service: Service, orgId: string, plan: boolean, blobs: ReturnType<typeof putBlobs>) {
  const r2 = r2Config();
  if (!r2) return reply({ error: "This server doesn't take R2 uploads." }, 503);
  try {
    return reply(plan ? { blobs: await planPuts(service, r2, orgId, blobs) } : await confirmPuts(service, r2, orgId, blobs));
  } catch (err) {
    return reply({ error: (err as Error).message }, 502);
  }
}

// `sweep: true`: removes this workspace's results over a day old (lib/host-result-sweep.ts). Any worker of the
// workspace may ask; it removes only what the TTL says is dead.
async function sweepWorkspace(service: Service, orgId: string) {
  try {
    return reply({ removed: await sweepResults(service, orgId) });
  } catch (err) {
    return reply({ error: (err as Error).message }, 502);
  }
}

// A download only for a blob an open command to this worker carries, so a key can't read the workspace's other blobs.
async function signRead(service: Service, worker: { id: string; org_id: string }, objectPath: string, sha: string) {
  const { data: named } = await service
    .from("cloud_commands")
    .select("id")
    .eq("org_id", worker.org_id)
    .eq("target_device", workerDevice(worker.id))
    .in("status", ["pending", "claimed"])
    .contains("payload", { attachments: [{ sha }] })
    .limit(1);
  if (!named?.length) return reply({ error: "No request to this worker carries that file." }, 403);
  // A Mac now puts the file straight into R2; one it put in the Supabase bucket is signed there.
  const r2 = r2Config();
  if (r2 && (await r2Head(r2, r2Key(worker.org_id, sha)).catch(() => null))) return reply({ url: presignGet(r2, r2Key(worker.org_id, sha)) });
  const { data, error } = await service.storage.from(BLOB_BUCKET).createSignedUrl(objectPath, READ_SECONDS);
  if (error) return reply({ error: error.message }, 404);
  return reply({ url: data.signedUrl });
}
