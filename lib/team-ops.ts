// The team snapshot and member-mutating operations, shared by weft.zip's
// server actions (lib/team-actions.ts) and the /api/teams JSON route. The
// package's `requireOrg` and "use cache"-bound server actions are broken
// under Next 16 (docs/architecture/teams.md), so we re-implement the gate
// in lib/teams.ts and these ops run against the same TeamContext. The
// behavior — permissions, last-owner rule, self rules, and every error
// message — is identical to the previous server-action version; the move
// only splits each op into its own function so the route can call them
// directly without going through a "use server" boundary.
import "server-only";
import { listOrgMembers, listPendingInvites, roleAtLeast, roleCan, roleLabel } from "@aimhuge/teams";
import type { TeamContext } from "./teams";
import { revokeInvite as revokeInviteRow, roleOptions } from "./teams";
import { runRenameTeam } from "./team-create";
import { runDeleteTeam } from "./team-delete";
import { runLinkProject, runUnlinkProject } from "./team-projects";
import { listVisibleProjects, runSetProjectAccess } from "./team-project-access";
import { withProjectVaults } from "./team-project-vaults";
import { runInvite } from "./team-invite";
import { revokeMemberDevices } from "./team-vault-rotate";
import { memberLogins } from "./team-member-logins";
import { syncTeamSeatsQuietly } from "./billing/seats";
import { TEAM_GATE_MESSAGE } from "./billing/upgrade";
import type { TeamActionResult, TeamInvite, TeamMember, TeamOp, TeamOrg, TeamSnapshot, TeamUser } from "./team-types";

// What a Free workspace is told when it tries to bring someone in, kept beside the upgrade dialog it opens.
export { TEAM_GATE_MESSAGE, runInvite };

// A two-line answer: both server actions and the API wrap a result in
// { ok, message? }. The plain helper keeps the call sites from re-typing
// the shape (and the eslint "no-unnecessary-condition" pass is happier with
// one place to audit).
function ok(message: string): TeamActionResult {
  return { ok: true, message };
}
function fail(message: string): TeamActionResult {
  return { ok: false, message };
}

// What every TeamSnapshot starts with: the viewer, the org, their role,
// the rest of their workspaces, and the management bit. Pulled out so
// teamSnapshot can compose it with the member/invite reads below.
function snapshotCore(ctx: TeamContext) {
  const user: TeamUser = {
    id: ctx.user.id,
    email: ctx.user.email,
    name: ctx.user.name,
    avatar: ctx.user.avatar,
  };
  const org: TeamOrg = { id: ctx.org.id, slug: ctx.org.slug, name: ctx.org.name };
  const orgs: TeamOrg[] = ctx.orgs.map((o) => ({ id: o.id, slug: o.slug, name: o.name, role: ctx.orgRoles?.[o.id] ?? (o.id === ctx.org.id ? ctx.role : undefined) }));
  const canManage = roleCan(ctx.role, "members.manage");
  // roleOptions gives the assignable roles for THIS actor (an owner sees
  // all three, an admin sees admin+member, a member sees none); roleLabels
  // is the unfiltered map so the read-only roster can label every row.
  const roleOptionsList = roleOptions(ctx.role).map((o) => ({ role: o.role, label: o.label, description: o.description }));
  const roleLabels = { owner: roleLabel("owner"), admin: roleLabel("admin"), member: roleLabel("member") };
  return { user, org, role: ctx.role, orgs, canManage, roleOptions: roleOptionsList, roleLabels };
}

// The whole snapshot the team page renders. members + (when canManage)
// pending invites, in parallel. RLS is off on `org_memberships` and
// `invitations`, so the service client is required; the cookie-bound
// client reads nothing here.
export async function teamSnapshot(ctx: TeamContext): Promise<TeamSnapshot> {
  const core = snapshotCore(ctx);
  const [members, pending, projects] = await Promise.all([
    listOrgMembers(ctx.service, ctx.org.id),
    core.canManage ? listPendingInvites(ctx.service, ctx.org.id) : Promise.resolve([]),
    listVisibleProjects(ctx),
  ]);
  const logins = await memberLogins(ctx.service, members.map((m) => m.user_id));
  const memberRows: TeamMember[] = members.map((m) => ({
    userId: m.user_id,
    email: m.email,
    name: m.display_name,
    login: logins.get(m.user_id) ?? null,
    role: m.role,
    joinedAt: m.created_at,
  }));
  // Each project's 🔐 vault (shared, or on which Mac), for the Projects rows' chip and Share secrets.
  const linked = await withProjectVaults(ctx, projects, memberRows);
  const optionsLoaded = linked.every((p) => p.vault !== undefined);
  const inviteVaults = core.canManage ? linked.flatMap((p) => p.vault?.shared ? [{ id: p.vault.shared.vaultId, repo: p.repo }] : []) : [];
  const eligible = new Set(inviteVaults.map((v) => v.id));
  const inviteRows: TeamInvite[] = pending.map((i) => ({
    id: i.id,
    email: i.invited_email,
    role: i.role,
    createdAt: i.created_at,
    expiresAt: i.expires_at,
    ...(optionsLoaded && "vault_ids" in i && Array.isArray(i.vault_ids) && { vaultIds: i.vault_ids.filter((id): id is string => typeof id === "string" && eligible.has(id)) }),
  }));
  return { ...core, members: memberRows, pending: inviteRows, projects: linked, ...(optionsLoaded && { inviteVaults }) };
}

// ─── change role ─────────────────────────────────────────────────────────

// Re-role an existing member. The actor can only set roles they could
// assign themselves (assignableRoles) and only touch members whose current
// role is at or below the actor's (roleAtLeast). An owner can't be demoted
// away from being the last owner.
export async function runChangeRole(ctx: TeamContext, userId: string, newRole: TeamContext["role"]): Promise<TeamActionResult> {
  if (!roleCan(ctx.role, "members.manage")) return fail("You don't have permission to change roles.");
  if (!userId) return fail("Missing member id.");
  if (userId === ctx.user.id) return fail("You can't change your own role. Hand the workspace to someone else first.");
  const allowed = roleOptions(ctx.role).map((o) => o.role);
  if (!allowed.includes(newRole)) return fail(`You can't assign the ${newRole} role.`);
  const { data: target } = await ctx.service
    .from("org_memberships")
    .select("role")
    .eq("org_id", ctx.org.id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!target) return fail("That person isn't a member of this workspace.");
  if (!roleAtLeast(ctx.role, target.role as TeamContext["role"])) {
    return fail("You can't change the role of someone at or above your own.");
  }
  // Never leave the org with zero owners: count the remaining owners if
  // we're about to demote one.
  if (target.role === "owner" && newRole !== "owner") {
    const { count } = await ctx.service
      .from("org_memberships")
      .select("user_id", { count: "exact", head: true })
      .eq("org_id", ctx.org.id)
      .eq("role", "owner");
    if ((count ?? 0) <= 1) return fail("You can't demote the workspace's only owner. Promote someone else first.");
  }
  const { error } = await ctx.service
    .from("org_memberships")
    .update({ role: newRole })
    .eq("org_id", ctx.org.id)
    .eq("user_id", userId);
  if (error) return fail(`Could not change role: ${error.message}`);
  return ok("Role updated.");
}

// ─── remove (or self-leave) ──────────────────────────────────────────────

// The rotate tick's server half: the removed member's machines are cut off *before* the membership
// goes, so no new grant can reach them while they are still a member's. A revoked device can't
// fetch a grant (the RLS on vault_grants wants a non-revoked device), and it has no grant for the
// new key version anyway — so the unwrap would fail even if it could.
//
// The key itself is turned in Electron main; this is the half the server can do on its own.
async function cutOffDevices(ctx: TeamContext, userId: string): Promise<string | null> {
  try {
    await revokeMemberDevices(ctx.service, ctx.org.id, userId);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "Those devices could not be cut off.";
  }
}

// The membership a removal touches, and the two rules that decide whether it may go: the actor has
// to be allowed to remove members, and has to be at least as senior as the target. The last-owner
// rule applies to self-leave too: a sole owner can't leave without first handing the workspace to
// someone else.
//
// Returns the target's role, or the reason the removal is refused.
async function checkRemoval(ctx: TeamContext, userId: string): Promise<{ role: string } | { problem: string }> {
  const isSelf = userId === ctx.user.id;
  if (!isSelf && !roleCan(ctx.role, "members.manage")) {
    return { problem: "You don't have permission to remove members." };
  }
  const { data: target } = await ctx.service
    .from("org_memberships")
    .select("role")
    .eq("org_id", ctx.org.id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!target) return { problem: "That person isn't a member of this workspace." };
  // The actor must be at least as senior as the target — but only when the
  // actor isn't leaving themselves.
  if (!isSelf && !roleAtLeast(ctx.role, target.role as TeamContext["role"])) {
    return { problem: "You can't remove someone at or above your own role." };
  }
  if (target.role === "owner") {
    const { count } = await ctx.service
      .from("org_memberships")
      .select("user_id", { count: "exact", head: true })
      .eq("org_id", ctx.org.id)
      .eq("role", "owner");
    if ((count ?? 0) <= 1) return { problem: "You can't leave the workspace as its only owner. Promote someone else first." };
  }
  return { role: target.role as string };
}

// Remove a member, or yourself (leave). Self-leave is always allowed unless
// it would strand the workspace with no owners. Clearing
// `profiles.current_org_id` keeps the switcher from pointing at an org the
// user is no longer in.
//
// `rotate` is the rotate-on-remove tick (docs/architecture/teams-vault.md, "Removal and rotation"):
// the removed member's devices are cut off before the membership goes, so no new grant can reach
// them. The key itself is turned in Electron main; this is the half the server can do.
export async function runRemove(ctx: TeamContext, userId: string, rotate = false): Promise<TeamActionResult> {
  if (!userId) return fail("Missing member id.");
  const isSelf = userId === ctx.user.id;
  const check = await checkRemoval(ctx, userId);
  if ("problem" in check) return fail(check.problem);
  // The rotate tick: the devices are cut off before the membership goes. A removal that left a live
  // machine behind is worse than no removal, so a failure here stops the removal.
  if (rotate && !isSelf) {
    const problem = await cutOffDevices(ctx, userId);
    if (problem) return fail(problem);
  }
  const { error } = await ctx.service
    .from("org_memberships")
    .delete()
    .eq("org_id", ctx.org.id)
    .eq("user_id", userId);
  if (error) return fail(`Could not remove member: ${error.message}`);
  // Clear the active-workspace pointer if it named this org. Best-effort:
  // the membership is already gone, so the worst case is a switcher that
  // points at a workspace the user can no longer open, which the gate
  // will heal.
  await ctx.service.from("profiles").update({ current_org_id: null }).eq("id", userId).eq("current_org_id", ctx.org.id);
  // One seat fewer on Team, prorated back (lib/billing/seats.ts).
  await syncTeamSeatsQuietly(ctx.service, ctx.org, ctx.user.email);
  return ok(isSelf ? "You left the workspace." : "Removed.");
}

// ─── revoke invite ───────────────────────────────────────────────────────

// Revoke a pending invite. The invite must belong to the same org as the
// ctx (membership writes would let a malicious actor revoke invites for an
// org they don't belong to otherwise — they can't, because the gate already
// filters by orgSlug, but the belt-and-braces check is cheap).
export async function runRevokeInvite(ctx: TeamContext, inviteId: string): Promise<TeamActionResult> {
  if (!roleCan(ctx.role, "members.manage")) return fail("You don't have permission to revoke invites.");
  if (!inviteId) return fail("Missing invite id.");
  const { data: invite } = await ctx.service.from("invitations").select("org_id").eq("id", inviteId).maybeSingle();
  if (!invite || invite.org_id !== ctx.org.id) return fail("That invite isn't from this workspace.");
  try {
    await revokeInviteRow(ctx.service, inviteId);
  } catch (err) {
    return fail(`Could not revoke invite: ${err instanceof Error ? err.message : "unknown"}`);
  }
  return ok("Invite revoked.");
}

// Dispatch a TeamOp to the right run* helper. The op is the request body's
// validated shape (lib/team-ops.ts is the only place the wire-format maps
// to a function). Anything not handled here is a programmer error, not a
// 4xx — the route's parser already rejected unknown shapes.
export async function runTeamOp(ctx: TeamContext, op: TeamOp): Promise<TeamActionResult> {
  switch (op.action) {
    case "invite":
      return runInvite(ctx, op.email, op.role, op.vaultIds);
    case "role":
      return runChangeRole(ctx, op.userId, op.role);
    case "remove":
      return runRemove(ctx, op.userId, op.rotate === true);
    case "revoke":
      return runRevokeInvite(ctx, op.inviteId);
    case "link-project":
      return runLinkProject(ctx, op.repo);
    case "unlink-project":
      return runUnlinkProject(ctx, op.repo);
    case "project-access":
      return runSetProjectAccess(ctx, op.repo, op.userId, op.grant);
    case "rename":
      return runRenameTeam(ctx, op.name);
    case "delete":
      return runDeleteTeam(ctx, op.confirm);
    default: {
      // Unreachable as long as TeamOp's union covers every action the
      // route parses; if a new variant is added without a runner, this
      // fails loudly instead of silently returning undefined.
      const exhaustive: never = op;
      throw new Error(`Unknown team op: ${JSON.stringify(exhaustive)}`);
    }
  }
}
