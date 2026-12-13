// The 🔐 drawer's one status line under a vault's name (docs/architecture/secrets.md, "The drawer and Settings →
// Secrets"): where the vault stands with the team, and the next step, which Settings → Secrets takes. One line instead
// of the badge, the share button, the join banner, the asks and the why-no-join hint the drawer used to stack.
import { confirmText, DEVICE_HINTS, JOIN_HINTS, receivedText } from "./vault-shared";
import type { PushLocalResult, VaultSummary } from "./vault-view";

// push: the action is Push (this Mac's values the team's vault has none for), run in place, not in Settings.
// send: the action is Send to…, opened in place (a Mac you or a teammate just signed in to can get this vault).
// accept: the action is Accept (another Mac sent this vault here), run in place with Touch ID, not in Settings.
// shared: the plain shared line, where the drawer puts who has it (components/VaultStatusLine.tsx) in place of the key version.
export type VaultStatus = { text: string; action: string | null; tone: "quiet" | "accent"; push?: true; accept?: true; send?: true; shared?: true };

// A removed or unregistered Mac can't act on anything vaultStatus says, so its standing comes first.
function deviceStatus(hint: VaultSummary["joinHint"]): VaultStatus | null {
  const action = hint && DEVICE_HINTS[hint];
  return hint && action ? { text: JOIN_HINTS[hint], action, tone: "accent" } : null;
}

// Where this Mac is in joining a vault its team shares.
function joinStatus(join: NonNullable<VaultSummary["join"]>): VaultStatus {
  if (join.state === "asked") return { text: "Waiting for an admin to approve this Mac", action: "Details", tone: "quiet" };
  if (join.confirm && join.state === "none") return { text: confirmText(join.confirm), action: null, tone: "quiet" };
  if (join.state === "granted") return { text: receivedText(join), action: join.from ? "Accept" : "Open shared vault", tone: "accent", accept: true };
  return { text: "Shared from another Mac; send it here from there, or", action: "Ask to join", tone: "quiet" };
}

// Whether Settings → Secrets offers Share… for this vault: a local one, on a Mac that may share.
export function offersShare(v: VaultSummary): boolean {
  return !v.shared && !v.join && !deviceStatus(v.joinHint);
}

// A shared vault: who with, and the values on this Mac only (stranded by a join) with Push, in place of the key version.
function sharedStatus(shared: NonNullable<VaultSummary["shared"]>, localOnly: number, sendable: string[] = []): VaultStatus {
  const who = `Shared with ${shared.org.name || "a workspace"}`;
  if (localOnly) return { text: `${who} · ${localOnly} only on this Mac`, action: "Push", tone: "accent", push: true };
  if (sendable.length) return { text: `${sendable.length === 1 ? sendable[0] : `${sendable.length} Macs`} can get it`, action: "Send to…", tone: "accent", send: true };
  return { text: `${who} · key v${shared.keyVersion}`, action: "Send to…", tone: "quiet", shared: true };
}

// The toast after Push: what went up, and what a teammate had filled first. null when there's nothing to say.
export function pushedText(result: PushLocalResult): string | null {
  if ("denied" in result) return null;
  const parts: string[] = [];
  const names = (list: { name: string }[]) => [...new Set(list.map((p) => p.name))].join(", ");
  if (result.pushed.length) parts.push(`${result.queued ? "Queued for your team (offline)" : "Shared with your team"}: ${names(result.pushed)}.`);
  if (result.kept.length) parts.push(`A teammate filled ${names(result.kept)} first; theirs is kept.`);
  return parts.join(" ") || null;
}

export function vaultStatus(v: VaultSummary): VaultStatus | null {
  const device = deviceStatus(v.joinHint);
  if (device) return device;
  const asking = v.requests?.length ?? 0;
  if (asking) return { text: `${asking} ${asking === 1 ? "Mac asks" : "Macs ask"} to join`, action: "Review", tone: "accent" };
  if (v.join) return joinStatus(v.join);
  if (v.shared) return sharedStatus(v.shared, v.localOnly ?? 0, v.sendable);
  if (v.joinHint) return { text: JOIN_HINTS[v.joinHint], action: v.joinHint === "signed-out" ? "Sign in" : null, tone: "quiet" };
  if (v.id.startsWith("github:") && v.secrets.some((s) => !s.missing)) return { text: "On this Mac only", action: "Share…", tone: "quiet" };
  return null;
}
