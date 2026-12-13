// Settings → Secrets' list of vaults (components/VaultList.tsx): one row per project's vault, before one is opened.
// What each row says: the project, its repo, how many secrets, who it's shared with, who has it, and the blanks.
import { holdersText, type VaultHolder } from "./vault-holders";
import { repoOf } from "./vault-shared";
import type { VaultSummary } from "./vault-view";

// The project's folder name: "groovenfill" for /Users/me/dev/groovenfill.
export function projectName(v: VaultSummary): string {
  return v.folder.split(/[\\/]/).filter(Boolean).at(-1) || v.label;
}

// The repo beside the project name, when it says something the name doesn't.
export function repoLine(v: VaultSummary): string {
  const repo = repoOf(v.id);
  return repo && repo !== projectName(v).toLowerCase() ? repo : "";
}

// "12 secrets"
export function secretsCount(v: VaultSummary): string {
  const n = new Set(v.secrets.map((s) => s.name)).size;
  return `${n} ${n === 1 ? "secret" : "secrets"}`;
}

// How many names still have no value: the ⚠ on the row.
export function blanksCount(v: VaultSummary): number {
  return new Set(v.secrets.filter((s) => s.missing).map((s) => s.name)).size;
}

// The row's second line: who it's shared with and who has it, or where a local vault stands.
export function sharingLine(v: VaultSummary, holders: VaultHolder[] | null): string {
  const asking = v.requests?.length ?? 0;
  const parts: string[] = [];
  if (v.shared) {
    parts.push(`Shared with ${v.shared.org.name || "a workspace"}`);
    const held = holders?.length ? holdersText(holders) : "";
    if (held) parts.push(held);
  } else if (v.join) {
    parts.push(v.join.state === "granted" ? "Sent to this computer: accept it" : "Shared from another computer");
  } else {
    parts.push(repoOf(v.id) ? "On this computer only" : "No GitHub repo, so it stays here");
  }
  if (asking) parts.push(`${asking} asking to join`);
  return parts.join(" · ");
}
