// Who has a shared vault (docs/architecture/teams-vault.md, "Who has it"): the computers holding its key, as
// electron/vault-holders.cjs reads them from public.vault_holders, and the words the 🔐 drawer and Settings → Secrets
// show for them. Names, people, times and states only. A teammate's machine may be a PC, so the copy says "computer".

// has: it opened the vault. sent: a copy of the key is waiting for it to accept. asked: it asked to join and nobody
// has approved it yet. removed: it was removed, or the key was rotated around it.
export type HolderState = "has" | "sent" | "asked" | "removed";

export interface VaultHolder {
  id: string;
  name: string;
  platform: string | null;
  person: string;
  mine: boolean;
  state: HolderState;
  // When it was sent, asked or removed.
  at: string | null;
  // The computer that sent it, or null for the one that shared it first (and for an ask).
  grantedBy: string | null;
}

export const HOLDER_STATE: Record<HolderState, string> = {
  has: "Has it",
  sent: "Sent, not accepted yet",
  asked: "Asked to join",
  removed: "Removed",
};

const ORDER: Record<HolderState, number> = { has: 0, sent: 1, asked: 2, removed: 3 };

// Has it first, then waiting, then removed; your own computers first within each.
export function sortHolders(holders: VaultHolder[]): VaultHolder[] {
  return [...holders].sort((a, b) => ORDER[a.state] - ORDER[b.state] || Number(b.mine) - Number(a.mine) || a.name.localeCompare(b.name));
}

// "Weft on MacBook-Air-3.local" → "MacBook-Air-3": a device row is named after the app and the host.
export function computerName(name: string): string {
  return name.replace(/^Weft on\s+/i, "").replace(/\.local$/i, "").trim() || name;
}

// How many have it and how many are waiting (sent, or asking).
export function holderCounts(holders: VaultHolder[]): { have: number; waiting: number } {
  return {
    have: holders.filter((h) => h.state === "has").length,
    waiting: holders.filter((h) => h.state === "sent" || h.state === "asked").length,
  };
}

// "2 computers have it · 1 waiting", "1 computer has it", or "" when nobody holds it yet.
export function holdersText(holders: VaultHolder[]): string {
  const { have, waiting } = holderCounts(holders);
  const parts: string[] = [];
  if (have) parts.push(have === 1 ? "1 computer has it" : `${have} computers have it`);
  if (waiting) parts.push(`${waiting} waiting`);
  return parts.join(" · ");
}

// The 🔐 drawer's line for a shared vault: "Shared with AimHuge · 2 computers have it · 1 waiting".
export function sharedHoldersText(orgName: string, holders: VaultHolder[]): string {
  return [`Shared with ${orgName || "a workspace"}`, holdersText(holders)].filter(Boolean).join(" · ");
}

// "Dec 13, 18:24" in the user's own time zone.
export function whenText(iso: string | null, locale?: string): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return at.toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
}

// The line under a holder's name: whose, and when and by which computer it went there.
export function holderDetail(h: VaultHolder, locale?: string): string {
  const whose = h.mine ? "yours" : h.person || "a teammate";
  const when = whenText(h.at, locale);
  if (h.state === "asked") return [whose, when && `asked ${when}`].filter(Boolean).join(" · ");
  if (h.state === "removed") return [whose, when && `removed ${when}`].filter(Boolean).join(" · ");
  if (!h.grantedBy) return [whose, when && `shared it ${when}`].filter(Boolean).join(" · ");
  return [whose, `sent${when ? ` ${when}` : ""} by ${computerName(h.grantedBy)}`].join(" · ");
}
