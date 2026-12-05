// POST /api/devices/confirm — a Mac of yours that can't reach your account key in iCloud Keychain asks weft.zip to
// email you a "Confirm this Mac" link (lib/mac-confirm.ts, docs/architecture/teams-vault.md "Your own Macs"). The Mac
// calls it on its own access token with { deviceId }; answers { sentTo } (masked) or an error.
import { connection } from "next/server";
import { requestConfirm } from "@/lib/mac-confirm";
import { resendSender } from "@/lib/share-grant-notify";
import { SITE } from "@/lib/site";
import { bearerUser, serviceClient } from "@/lib/web-session";

export async function POST(req: Request) {
  await connection();
  const user = await bearerUser(req);
  if (!user) return Response.json({ error: "signed-out" }, { status: 401 });
  const service = serviceClient();
  if (!service) return Response.json({ error: "unconfigured" }, { status: 503 });
  const body = (await req.json().catch(() => null)) as unknown;
  const { status, json } = await requestConfirm({ service, send: resendSender(), origin: SITE }, user, body);
  return Response.json(json, { status });
}
