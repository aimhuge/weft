// The shapes Weft's team UI works with, shared by weft.zip (lib/teams.ts, lib/team-ops.ts, app/api/teams), the desktop's
// forwarder (app/api/account/team) and the board (lib/use-team.ts, components/TeamSettings.tsx). Plain types only:
// the board imports this file, so nothing here may pull in server code or @aimhuge/teams.

import type { UpgradeReason } from "./billing/upgrade";

export type TeamRole = "owner" | "admin" | "member";

// `role` is the viewer's role in that workspace; the switcher shows it beside each name.
export type TeamOrg = { id: string; slug: string; name: string; role?: TeamRole };

// A GitHub repo ("owner/name") linked to a workspace: a team has many projects. `access` is the members (user ids)
// granted it; owners and admins always see every project. Filled only for those who manage the team, and a member's
// snapshot lists only the projects they were granted (lib/team-project-access.ts).
// `vault` is the project's 🔐 vault as the team page sees it (lib/team-project-vaults.ts): metadata only, never a
// value or a key. Missing when the server couldn't read it.
export type TeamProject = { repo: string; addedAt: string; addedBy: string | null; access: string[]; vault?: TeamProjectVault };

// A Mac holding the vault key for a shared vault, or keeping an unshared vault for the repo.
export type TeamVaultDevice = { name: string; person: string; lastSeen: string | null };

// A teammate's Mac asking to join a shared vault, waiting on an admin's Approve (on a Mac that holds the key).
export type TeamVaultAsk = { id: string; person: string; deviceName: string; fingerprint: string };

// shared: the workspace shares the vault, with the Macs that hold its key and (for admins) the asks waiting.
// localOn: the members' Macs that keep an unshared vault with values for the repo (devices.local_vaults).
export type TeamProjectVault = {
  shared: { vaultId: string; keyVersion: number; devices: TeamVaultDevice[]; asks: TeamVaultAsk[] } | null;
  localOn: TeamVaultDevice[];
};

export type TeamUser = { id: string; email: string | null; name: string | null; avatar: string | null };

// `login` is the GitHub login they signed in with, when they did; it matches them to their repos' collaborators.
export type TeamMember = {
  userId: string;
  email: string | null;
  name: string | null;
  login?: string | null;
  role: TeamRole;
  joinedAt: string;
};

export type TeamInvite = { id: string; email: string; role: TeamRole; createdAt: string; expiresAt: string; vaultIds?: string[] };
export type TeamInviteVault = { id: string; repo: string };

// A role the viewer may hand out, with the words the invite form shows for it.
export type RoleOption = { role: TeamRole; label: string; description: string };

// Everything a team page shows for one workspace, from the viewer's side. `pending` is empty unless canManage.
export type TeamSnapshot = {
  user: TeamUser;
  org: TeamOrg;
  role: TeamRole;
  orgs: TeamOrg[];
  canManage: boolean;
  members: TeamMember[];
  pending: TeamInvite[];
  inviteVaults?: TeamInviteVault[];
  projects: TeamProject[];
  roleOptions: RoleOption[];
  roleLabels: Record<TeamRole, string>;
};

// One change to a workspace: the body of POST /api/teams (weft.zip) and POST /api/account/team (desktop).
export type TeamOp =
  | { org: string; action: "invite"; email: string; role: TeamRole; vaultIds?: string[] }
  | { org: string; action: "role"; userId: string; role: TeamRole }
  | { org: string; action: "remove"; userId: string; rotate?: boolean }
  | { org: string; action: "revoke"; inviteId: string }
  | { org: string; action: "link-project"; repo: string }
  | { org: string; action: "unlink-project"; repo: string }
  // Owners and admins only; `grant` false takes the access away.
  | { org: string; action: "project-access"; repo: string; userId: string; grant: boolean }
  // Owners only; the slug stays, so links and synced boards keep working.
  | { org: string; action: "rename"; name: string }
  // Owners only, and only while they're in another team too; `confirm` is the team's name, typed.
  | { org: string; action: "delete"; confirm: string };

// POST /api/teams with this body makes a new workspace the caller owns (no `org`: it doesn't exist yet).
// The answer's `slug` is the new workspace, so the page can switch to it.
// `slug` is a hint, the GitHub org the team was made from: the slug follows it, not the (editable) display name.
export type NewTeamOp = { action: "create"; name: string; slug?: string };
export type NewTeamResult = TeamActionResult & { slug?: string };

// The longest team name, for a new team and a rename alike.
export const TEAM_NAME_MAX = 60;

// `upgrade` is set when a paywall refused the action: the client opens the upgrade dialog for that reason.
export type TeamActionResult = { ok: boolean; message?: string; upgrade?: UpgradeReason };

// What the team components call. On weft.zip these are server actions (components/team/web-actions.ts); in the
// desktop's Settings they post through the board's forwarder (lib/use-team.ts).
export type TeamClientActions = {
  invite: (email: string, role: TeamRole, vaultIds?: string[]) => Promise<TeamActionResult>;
  changeRole: (userId: string, role: TeamRole) => Promise<TeamActionResult>;
  // `rotate` asks for the shared vaults' keys to be turned around the removed member
  // (docs/architecture/teams-vault.md, "Removal and rotation"). The desktop does the crypto in main
  // and the server writes it; the browser on weft.zip has no main, so it only cuts the devices off.
  remove: (userId: string, rotate?: boolean) => Promise<TeamActionResult>;
  revoke: (inviteId: string) => Promise<TeamActionResult>;
  addProject: (repo: string) => Promise<TeamActionResult>;
  removeProject: (repo: string) => Promise<TeamActionResult>;
  setProjectAccess: (repo: string, userId: string, grant: boolean) => Promise<TeamActionResult>;
  createTeam: (name: string, slug?: string) => Promise<NewTeamResult>;
  // By slug, not the loaded team: Settings → Teams renames any team you own from its list.
  renameTeam: (slug: string, name: string) => Promise<TeamActionResult>;
  deleteTeam: (slug: string, confirm: string) => Promise<TeamActionResult>;
};

// The desktop's rotate call, as the board sees it (window.weft.vault.rotate, from electron/preload.cjs).
//
// The new vault key is made in Electron main, because that is the only place a vault key exists;
// the board only asks for the rotate and reads back the names of the values to change at their
// providers. Names only — never a value, never a key.
export type VaultRotateResult = {
  ok: boolean;
  error?: string;
  // How many vaults were turned.
  rotated?: number;
  namesToRotate?: string[];
};

// "owner/name" as GitHub spells it.
export const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export const TEAM_ROLES: readonly TeamRole[] = ["owner", "admin", "member"];

// What each role can do in Weft, under the invite form's role select. Weft's own words: @aimhuge/teams's
// roleDescription is BlastCP's (posts, channels, properties).
export const ROLE_DESCRIPTIONS: Record<TeamRole, string> = {
  owner: "Everything, including billing, other owners and the team itself.",
  admin: "Invite and remove people, change roles, link projects and manage billing.",
  member: "Sees the team's projects, synced boards and people. Can't invite or change roles.",
};

export function isTeamRole(value: unknown): value is TeamRole {
  return typeof value === "string" && (TEAM_ROLES as readonly string[]).includes(value);
}
