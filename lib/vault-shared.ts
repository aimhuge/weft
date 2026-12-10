// The shared vault's types and the words the 🔐 drawer shows for one
// (docs/architecture/teams-vault.md, "What the 🔐 drawer shows"). The vault itself lives in
// lib/vault-view.ts; these types live here so the drawer's parts (components/VaultParts.tsx) and
// the IPC contract can name them without growing that file past the cap.
//
// Everything here is metadata: an org's id, slug and name, the vault key's version, the server
// version the shadow is at, and when the recovery key was last shown. No key material, no
// ciphertext, no wrapped key.

export interface VaultOrg {
  id: string;
  slug: string;
  name: string;
  // How many people are in the workspace. A team of one doesn't need to share with itself (Q15).
  members: number;
  // Whether the user can share a vault here. Missing means unknown, and the server has the last word.
  admin?: boolean;
}

// A vault the workspace already shares for this repo, on a Mac that isn't in it yet.
export interface VaultJoin {
  vaultId: string;
  orgId: string;
  repo: string;
  // none: not asked. asked: waiting for an admin. granted: approved, and ready to open here.
  state: "none" | "asked" | "granted";
  // This Mac's fingerprint, to read to the admin who approves it.
  fingerprint: string;
  // granted by a send (Send to… on another Mac): which Mac sent it, and whose. Missing for an approved Ask to join.
  from?: { device: string; person: string };
  // not in it yet, and this Mac asked to be confirmed by email: where that stands (electron/vault-account.cjs).
  confirm?: MacConfirm;
}

// The email path for your own Mac: none (not asked), sent (check your inbox), confirmed (waiting for a holder Mac).
export interface MacConfirm {
  state: "none" | "sent" | "confirmed" | "ready";
  sentTo?: string | null;
  holder?: string | null;
}

// Where this Mac stands with your account's other Macs (electron/vault-account.cjs). ready: the account key is in this
// Mac's iCloud Keychain, so your vaults open here by themselves. elsewhere: the account key exists but this Mac's iCloud
// Keychain doesn't have it (another Apple ID, or iCloud Keychain off). unavailable: this build can't use iCloud Keychain.
export interface AccountStatus {
  keychain: "ready" | "elsewhere" | "unavailable" | "signed-out";
  confirm?: MacConfirm;
}

// Settings → Devices' line for this Mac and your other Macs.
export function accountText(status: AccountStatus): string {
  if (status.keychain === "ready" && status.confirm) return `Some vaults are still waiting for a copy of their key in your iCloud Keychain. ${confirmText(status.confirm)}`;
  if (status.keychain === "ready") return "Your vaults open on your other Macs by themselves, through your iCloud Keychain.";
  const why = status.keychain === "elsewhere" ? "This Mac's iCloud Keychain doesn't have your Weft account key (another Apple ID, or iCloud Keychain is off)." : "This build of Weft can't use iCloud Keychain yet.";
  return `${why} ${confirmText(status.confirm)}`;
}

// The email path's words.
export function confirmText(confirm?: MacConfirm): string {
  if (confirm?.state === "ready") return "Confirmed · your shared vaults are available on this Mac.";
  if (confirm?.state === "confirmed") return confirm.holder ? `Confirmed · waiting for ${confirm.holder}` : "Confirmed · waiting for one of your Macs that has your vaults";
  if (confirm?.state === "sent") return `Check ${confirm.sentTo ?? "your email"} and confirm this Mac there.`;
  return "Confirm this Mac by email and your other Macs send it your vaults.";
}

// A Mac a vault can be sent to (electron/vault-send.cjs): its name, whose it is, and its fingerprint, worked out in
// main from the public key the vault will be sealed to. The receiving Mac shows its own in Settings → Devices.
export interface VaultSendTarget {
  id: string;
  name: string;
  person: string;
  mine: boolean;
  fingerprint: string;
  lastSeenAt: string | null;
}

export type VaultSendResult = { denied: true } | { sent: string[]; failed: { name: string; error: string }[] };

// The toast after a send: who got it, who didn't and why. null when Touch ID was cancelled.
export function sentText(result: VaultSendResult): string | null {
  if ("denied" in result) return null;
  const parts: string[] = [];
  if (result.sent.length) parts.push(`Sent to ${result.sent.join(", ")}: accept it there.`);
  for (const f of result.failed) parts.push(`${f.name}: ${f.error}`);
  return parts.join(" ") || null;
}

// The receiving Mac's line: "m5air shared aimhuge/weft with this Mac".
export function receivedText(join: VaultJoin): string {
  if (!join.from) return "An admin approved this Mac";
  return `${join.from.device || join.from.person} shared ${join.repo} with this Mac`;
}

// Why a local vault's header has no "Ask to join" (electron/vault-team.cjs joinHintFor). signed-out: this
// Mac isn't signed in to a Weft account. none: no workspace shares this repo yet. error: the lookup failed.
// revoked: this Mac was removed from the account (Re-add). unregistered: it couldn't register (Try again).
export type VaultJoinHint = "signed-out" | "none" | "error" | "revoked" | "unregistered";

// The line the drawer shows for each, under the vault's header.
export const JOIN_HINTS: Record<VaultJoinHint, string> = {
  "signed-out": "Sign in to see this vault from your other Macs.",
  none: "Not shared yet: press Share… on the Mac that has these secrets and send it to this Mac.",
  error: "Couldn't check for a shared vault (offline?). Reopen the drawer to try again.",
  revoked: "This Mac was removed from your account, so it can't share or join.",
  unregistered: "This Mac couldn't register with your account, so it can't share or join.",
};

// The device hints, which stop sharing and joining and come with a button of their own (components/DeviceStanding.tsx).
export const DEVICE_HINTS: Partial<Record<VaultJoinHint, string>> = { revoked: "Re-add it", unregistered: "Try again" };

// The team that linked a vault's repo as a project (Settings → Teams → Projects): the vault is that team's.
export interface VaultLinked {
  orgId: string;
  name: string;
}

// What linking a repo did to this Mac's vault for it (electron/vault-shared-api.cjs, shareRepo).
// skipped: none (no vault for the repo on this Mac), shared (already the team's), exists (the team's vault is there
// and this Mac asks to join it by itself). denied: Touch ID was cancelled.
export interface RepoShareResult {
  skipped?: "none" | "shared" | "exists";
  denied?: boolean;
  vaultId?: string;
  secrets?: number;
  sealed?: number;
  keptLocal?: string[];
}

// A teammate's Mac waiting for an admin to approve it. Its fingerprint is what the two compare.
export interface VaultDeviceRequest {
  id: string;
  person: string;
  deviceName: string;
  fingerprint: string;
}

// What a shared vault's header shows. `org` is the workspace the vault belongs to; the local id
// is replaced by the shared one in the header.
export interface VaultShared {
  org: { id: string; slug: string; name: string };
  // The server's id for this vault — the one the team's pages and the recovery key's page use.
  vaultId: string;
  // The vault key's version. It goes up when the key is rotated (card 9).
  keyVersion: number;
  // The server version the local shadow is at. It changes when a teammate writes.
  serverVersion: number;
  // When the recovery key was last shown (card 10), or null while it hasn't been.
  recoveryShownAt: string | null;
}

// The workspaces the user can share a local vault with, best first. A workspace of one counts: sharing there is
// how the vault reaches your own other Macs. The one named like the repo's owner (aimhuge/weft → AimHuge) comes
// first, so Share… doesn't default to some other team the user happens to be in.
export function shareTargets(orgs: VaultOrg[], repo = ""): VaultOrg[] {
  const owner = repo.split("/")[0]?.toLowerCase() ?? "";
  const own = (o: VaultOrg) => Boolean(owner) && (o.slug.toLowerCase() === owner || o.name.toLowerCase().replace(/[^a-z0-9]/g, "") === owner.replace(/[^a-z0-9]/g, ""));
  return orgs.filter((o) => o.members > 0 && o.admin !== false).sort((a, b) => Number(own(b)) - Number(own(a)));
}

// Who Share… offers a vault to: the team that linked its repo first, since any member of it may share it there, then
// the workspaces the user runs.
export function shareOfferOrg(orgs: VaultOrg[], repo: string, linked?: VaultLinked): VaultOrg | null {
  const team = linked && orgs.find((o) => o.id === linked.orgId);
  return team ?? shareTargets(orgs, repo)[0] ?? null;
}

// The badge's words: who the vault is shared with.
export function sharedLabel(shared: VaultShared): string {
  return shared.org.name ? `Shared with ${shared.org.name}` : "Shared";
}

// The badge's tooltip: which key version the vault is on, and when it was bumped.
export function keyVersionTitle(shared: VaultShared, bumpedBy?: string | null, bumpedAt?: string | null): string {
  const parts = [`vault key version ${shared.keyVersion}`];
  if (bumpedAt) parts.push(`bumped on ${bumpedAt}`);
  if (bumpedBy) parts.push(`by ${bumpedBy}`);
  return parts.join(" — ");
}

// The header's name for a shared vault: the workspace's name, then the repo.
export function sharedTitle(shared: VaultShared, repo: string): string {
  return `${shared.org.name} · ${repo}`;
}

// The GitHub repo a vault belongs to: "owner/name" out of the vault's id ("github:owner/name").
// A vault with no GitHub remote (a plain folder) has no repo, and can't be shared.
export function repoOf(vaultId: string): string {
  const id = vaultId.startsWith("github:") ? vaultId.slice("github:".length) : "";
  return /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(id) ? id : "";
}
