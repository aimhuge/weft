// POST /api/devices/confirm/accept — Confirm pressed on /confirm-mac (a form post, so it works with no script). The
// token in the form is the proof: it only ever went to the account's email. Redirects back to the page with the result.
import { connection } from "next/server";
import { acceptConfirm } from "@/lib/mac-confirm";
import { serviceClient } from "@/lib/web-session";

export async function POST(req: Request) {
  await connection();
  const service = serviceClient();
  const form = await req.formData().catch(() => null);
  const field = form?.get("t");
  const token = typeof field === "string" ? field : "";
  const result = service ? await acceptConfirm({ service }, token) : "invalid";
  const url = new URL("/confirm-mac", req.url);
  if (result !== "invalid") url.searchParams.set("t", token);
  return Response.redirect(url, 303);
}
