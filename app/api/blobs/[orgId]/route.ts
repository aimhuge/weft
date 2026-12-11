// POST /api/blobs/[orgId] — how a signed-in Mac, the weft.zip board or the phone puts blobs straight into R2
// (lib/blob-put.ts, docs/architecture/r2.md "Retiring Supabase storage"). `{ action: "put", blobs: [{ sha, type }] }`
// answers a create-only presigned PUT per sha, or `have` for one R2 already holds; `{ action: "done", blobs }` checks
// R2 has them and records them in blob_mirror, which every reader signs from.
//
// Cookie or `Authorization: Bearer <jwt>` (requestSession); the gate is the visitor's membership row, read with the
// service key. On weft.zip only: a desktop server has no service key or R2 settings and answers 503, so an uploader
// falls back to the Supabase bucket, as builds from before this route always do.
import { NO_STORE } from "@/lib/app-share-reply";
import { confirmPuts, planPuts, putBlobs } from "@/lib/blob-put";
import { r2Config } from "@/lib/r2";
import { requestSession, serviceClient } from "@/lib/web-session";

const ORG_RE = /^[0-9a-f-]{36}$/i;

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

export async function POST(req: Request, ctx: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await ctx.params;
  if (!ORG_RE.test(orgId)) return reply({ error: "Bad request" }, 400);
  const service = serviceClient();
  const r2 = r2Config();
  if (!service || !r2) return reply({ error: "This server doesn't take blob uploads." }, 503);
  const body = (await req.json().catch(() => null)) as { action?: unknown } | null;
  const blobs = putBlobs(body);
  if (!blobs.length || (body?.action !== "put" && body?.action !== "done")) return reply({ error: "Send an action and the blobs' shas." }, 400);
  const { user } = await requestSession(req);
  if (!user) return reply({ error: "Sign in first." }, 401);
  const { data: member } = await service.from("org_memberships").select("role").eq("org_id", orgId).eq("user_id", user.id).maybeSingle();
  if (!member) return reply({ error: "You aren't in that workspace." }, 403);
  try {
    if (body.action === "put") return reply({ blobs: await planPuts(service, r2, orgId, blobs) });
    return reply(await confirmPuts(service, r2, orgId, blobs));
  } catch (err) {
    return reply({ error: (err as Error).message }, 502);
  }
}
