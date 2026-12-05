// weft.zip's side of confirming a new Mac by email (docs/architecture/teams-vault.md, "Your own Macs", the email
// path): for a Mac of yours that can't reach the account key in iCloud Keychain. The Mac asks (POST
// /api/devices/confirm, on its own access token); this emails the account's address a link naming the Mac and its
// fingerprint; opening it and pressing Confirm (POST /api/devices/confirm/accept) marks the Mac confirmed, and any of
// your Macs that holds vaults seals them to it on its own (confirmed_device_gaps,
// supabase/migrations/20261205095105_vault_account_key.sql).
//
// The token is 32 random bytes; only its SHA-256 is stored. A confirmation is for the public key the email named, so a
// device row whose key changed afterwards isn't confirmed. The link alone confirms nothing: a mail scanner that opens
// links doesn't press the button.
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { SendEmail } from "./share-grant-notify";
import { formatFingerprint } from "./team-devices-view";

// One request a Mac per this long, so the endpoint can't be used to flood an inbox.
export const RESEND_MS = 60 * 1000;

export interface ConfirmDeps {
  service: SupabaseClient;
  send: SendEmail | null;
  origin: string;
  now?: () => Date;
  token?: () => string;
}

type Device = { id: string; user_id: string; name: string; public_key: string; revoked_at: string | null };

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

// The fingerprint every Weft shows for a key: the first 16 bytes of SHA-256 of the raw key, in 8 groups of 4.
export function keyFingerprint(publicKey: string): string {
  return formatFingerprint(createHash("sha256").update(Buffer.from(publicKey, "base64")).digest("hex").slice(0, 32));
}

function emailBody(link: string, name: string, print: string) {
  const text = `Weft on a new Mac asks to open your secrets.\n\nMac: ${name}\nFingerprint: ${print}\n\nIf this is your Mac, and the fingerprint matches Settings → Devices on it, confirm it here:\n${link}\n\nThen any of your Macs that has your vaults sends them to it. If it isn't yours, ignore this email and remove the Mac in Settings → Devices.`;
  const html = `<p>Weft on a new Mac asks to open your secrets.</p><p><b>Mac:</b> ${escape(name)}<br><b>Fingerprint:</b> <code>${print}</code></p><p>If this is your Mac, and the fingerprint matches Settings → Devices on it, <a href="${link}">confirm it</a>.</p><p>Then any of your Macs that has your vaults sends them to it. If it isn't yours, ignore this email and remove the Mac in Settings → Devices.</p>`;
  return { text, html };
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

// "a•••@gmail.com": where the email went, without spelling the address out on a screen.
export function maskEmail(email: string): string {
  const [name, domain] = email.split("@");
  return name && domain ? `${name[0]}•••@${domain}` : "your email";
}

/** The Mac asks for its confirmation email. */
export async function requestConfirm(deps: ConfirmDeps, user: { id: string; email: string | null }, body: unknown) {
  const deviceId = (body as { deviceId?: unknown } | null)?.deviceId;
  if (typeof deviceId !== "string" || !deviceId) return { status: 400, json: { error: "bad-request" } };
  if (!deps.send) return { status: 503, json: { error: "unconfigured" } };
  // A bearer token can outlive an address change. Send to the account's current verified inbox.
  const { data: { user: account }, error: accountError } = await deps.service.auth.admin.getUserById(user.id);
  if (accountError) return { status: 503, json: { error: "account-unavailable" } };
  const email = account?.email;
  if (!email || !account.email_confirmed_at) return { status: 409, json: { error: "no-email" } };
  const { data: device } = await deps.service.from("devices").select("id, user_id, name, public_key, revoked_at").eq("id", deviceId).maybeSingle<Device>();
  if (!device || device.user_id !== user.id || device.revoked_at) return { status: 404, json: { error: "not-found" } };
  return sendConfirmation(deps, deps.send, email, device);
}

async function sendConfirmation(deps: ConfirmDeps, send: SendEmail, email: string, device: Device) {
  const now = deps.now?.() ?? new Date();
  const { data: last, error: lookupError } = await deps.service.from("device_confirmations").select("created_at").eq("device_id", device.id).order("created_at", { ascending: false }).limit(1).maybeSingle<{ created_at: string }>();
  if (lookupError) return { status: 503, json: { error: "unavailable" } };
  if (last && now.getTime() - Date.parse(last.created_at) < RESEND_MS) return { status: 429, json: { error: "wait", sentTo: maskEmail(email) } };
  const token = deps.token?.() ?? randomBytes(32).toString("base64url");
  const digest = hashToken(token);
  const { error } = await deps.service.from("device_confirmations").insert({ user_id: device.user_id, device_id: device.id, public_key: device.public_key, token_hash: digest, sent_to: maskEmail(email) });
  if (error) return { status: 500, json: { error: "not-saved" } };
  const print = keyFingerprint(device.public_key);
  const { text, html } = emailBody(`${deps.origin}/confirm-mac?t=${encodeURIComponent(token)}`, device.name, print);
  try {
    await send(email, `Confirm this Mac: ${device.name}, ${print}`, text, html);
  } catch {
    await deps.service.from("device_confirmations").delete().eq("token_hash", digest).is("confirmed_at", null);
    return { status: 502, json: { error: "email-failed" } };
  }
  return { status: 200, json: { sentTo: maskEmail(email) } };
}

type Confirmation = { id: string; user_id: string; device_id: string; public_key: string; expires_at: string; confirmed_at: string | null };

// What the confirm page shows for a token: the Mac and its fingerprint, or why it can't be confirmed.
export async function peekConfirm(deps: Pick<ConfirmDeps, "service" | "now">, token: string) {
  if (typeof token !== "string" || !token) return { state: "invalid" as const };
  const { data: row } = await deps.service.from("device_confirmations").select("id, user_id, device_id, public_key, expires_at, confirmed_at").eq("token_hash", hashToken(token)).maybeSingle<Confirmation>();
  if (!row) return { state: "invalid" as const };
  const { data: device } = await deps.service.from("devices").select("id, user_id, name, public_key, revoked_at").eq("id", row.device_id).maybeSingle<Device>();
  if (!device || device.user_id !== row.user_id || device.revoked_at || device.public_key !== row.public_key) return { state: "invalid" as const };
  const facts = { name: device.name, fingerprint: keyFingerprint(row.public_key) };
  if (row.confirmed_at) return { state: "confirmed" as const, ...facts };
  if (Date.parse(row.expires_at) <= (deps.now?.() ?? new Date()).getTime()) return { state: "expired" as const, ...facts };
  return { state: "pending" as const, ...facts, id: row.id };
}

/** Confirm pressed on the page. */
export async function acceptConfirm(deps: Pick<ConfirmDeps, "service" | "now">, token: string) {
  const peek = await peekConfirm(deps, token);
  if (peek.state !== "pending") return peek.state;
  const at = (deps.now?.() ?? new Date()).toISOString();
  const { data, error } = await deps.service.from("device_confirmations").update({ confirmed_at: at }).eq("id", peek.id).gt("expires_at", at).is("confirmed_at", null).select("id").maybeSingle();
  if (error) return "invalid";
  if (data) return "confirmed";
  const current = await peekConfirm(deps, token);
  return current.state === "pending" ? "invalid" : current.state;
}
