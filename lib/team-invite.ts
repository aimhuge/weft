// Invitation membership and vault choices share a database transaction. Only its committed
// link goes to the mailer. An omitted selection preserves a pending invite's existing scope.
import "server-only";
import { inviteClaimUrl, inviteEmailBody, mintInviteToken, roleCan } from "@aimhuge/teams";
import { workspaceCanHaveMembers } from "./billing/plan-gate";
import { syncTeamSeatsQuietly } from "./billing/seats";
import { TEAM_GATE_MESSAGE } from "./billing/upgrade";
import { inviteMailer, isPlausibleEmail, normalizeEmail, roleOptions, type TeamContext } from "./teams";
import type { TeamActionResult } from "./team-types";

function validateRecipient(ctx: TeamContext, emailRaw: string, role: TeamContext["role"]): TeamActionResult | null {
  if (!roleCan(ctx.role, "members.manage")) return { ok: false, message: "You don't have permission to invite members." };
  if (!isPlausibleEmail(emailRaw)) return { ok: false, message: "Enter a valid email address." };
  if (!roleOptions(ctx.role).some((option) => option.role === role)) return { ok: false, message: `You can't assign the ${role} role.` };
  const email = normalizeEmail(emailRaw);
  if (ctx.user.email && email === normalizeEmail(ctx.user.email)) return { ok: false, message: "That's you." };
  return null;
}

export async function runInvite(ctx: TeamContext, emailRaw: string, role: TeamContext["role"], vaultIds?: string[]): Promise<TeamActionResult> {
  const invalid = validateRecipient(ctx, emailRaw, role);
  if (invalid) return invalid;
  const email = normalizeEmail(emailRaw);
  if (!(await workspaceCanHaveMembers(ctx.service, ctx.org.id))) return { ok: false, message: TEAM_GATE_MESSAGE, upgrade: "teams" };

  const args = { p_org_id: ctx.org.id, p_actor: ctx.user.id, p_email: email, p_role: role, p_vault_ids: vaultIds ?? null };
  const { data: profile, error: lookupError } = await ctx.service.from("profiles").select("id").eq("email", email).maybeSingle<{ id: string }>();
  if (lookupError) return { ok: false, message: "Could not check for an existing Weft account." };
  if (profile) {
    const added = await ctx.service.rpc("add_vault_invitee", { ...args, p_user_id: profile.id });
    if (added.error) return { ok: false, message: `Could not add member: ${added.error.message}` };
    if (added.data !== true) return { ok: true, message: "Already on the team." };
    await syncTeamSeatsQuietly(ctx.service, ctx.org, ctx.user.email);
    return { ok: true, message: `Added ${email}.` };
  }

  const mailer = inviteMailer();
  if (!mailer) return { ok: false, message: "Email isn't set up on this Weft (RESEND_API_KEY)." };
  try {
    const { data, error } = await ctx.service.rpc("prepare_vault_invitation", { ...args, p_token: mintInviteToken() }).single<{
      invite_token: string; role: TeamContext["role"]; already_pending: boolean;
    }>();
    if (error) throw new Error(error.message);
    const text = inviteEmailBody({
      orgName: ctx.org.name, appName: "Weft", role: data.role, claimUrl: inviteClaimUrl(data.invite_token), inviterEmail: ctx.user.email,
    });
    await mailer.send({
      to: email, subject: `You've been invited to ${ctx.org.name} on Weft`,
      text: text + "\n\nTo receive any project vaults included in this invitation, sign in with this email address.",
    });
    return { ok: true, message: data.already_pending ? `Invite re-sent… (${email})` : `Invite sent to ${email}.` };
  } catch (err) {
    return { ok: false, message: `Could not create invite: ${err instanceof Error ? err.message : "unknown"}` };
  }
}
