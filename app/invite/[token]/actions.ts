"use server";

// The invite row and the membership change are locked in the same transaction. The
// service-only RPC binds any vault handoff to the invited address's verified account.
import { invalidateOrgAccess, lookupInviteByToken, setCurrentOrg } from "@aimhuge/teams";
import { redirect } from "next/navigation";
import { serviceClient, webUser } from "@/lib/web-session";
import { syncTeamSeatsQuietly } from "@/lib/billing/seats";

// Read a single FormData field as a string (file entries would otherwise stringify to "[object Object]").
function formText(formData: FormData, name: string): string {
  const v = formData.get(name);
  return typeof v === "string" ? v : "";
}

// The action takes a `prev` state because useActionState hands one in. We
// ignore it: the only return path that matters is the redirect on success.
export async function joinWorkspace(
  _prev: { ok: false; message: string },
  formData: FormData,
): Promise<{ ok: false; message: string }> {
  const token = formText(formData, "token").trim();
  if (!token) return { ok: false, message: "Missing invite token." };

  const service = serviceClient();
  if (!service) return { ok: false, message: "Invites aren't available on this deployment." };

  const user = await webUser();
  if (!user) return { ok: false, message: "Sign in first, then click the link again." };

  const lookup = await lookupInviteByToken(service, token).catch(() => null);
  if (!lookup) return { ok: false, message: "This invite link has expired or was revoked." };

  try {
    const accepted = await service.rpc("accept_vault_invitation", {
      p_token: token, p_user_id: user.id, p_email: user.email ?? "",
    });
    if (accepted.error) throw new Error(accepted.error.message);
    if (accepted.data !== true) return { ok: false, message: "This invite link has expired or was revoked." };
    invalidateOrgAccess({ orgId: lookup.org.id, userId: user.id });
    await setCurrentOrg(service, user.id, lookup.org.id);
    // On Team the person who just joined is a seat: the Stripe quantity follows (lib/billing/seats.ts).
    await syncTeamSeatsQuietly(service, lookup.org, user.email ?? null);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Could not accept this invite." };
  }

  // The redirect target is the org the invite points at — never a slug the
  // form could have forged. joined=1 lets the team page flash a "Welcome" line
  // the same way the SignedInPrompt does.
  redirect(`/${lookup.org.slug}/team?joined=1`);
}
