// The Settings search box's vault hits (components/SettingsSearch.tsx): a project's vault by its project name or repo,
// by a secret's name in it, or by the sharing words ("share", "who has", "devices", "send"), each landing on that vault
// in Settings → Secrets. Names only: a secret's value, or its masked tail, is never searched or shown.
import { SETTINGS_PAGES } from "./settings-nav";
import { norm, score, type ScoredHit } from "./settings-search";
import { projectName } from "./vault-list";
import { repoOf } from "./vault-shared";
import type { VaultSummary } from "./vault-view";

const SHARE_WORDS = "share shared sharing send to who has it devices computers macs holders accepted waiting";
const PAGE = SETTINGS_PAGES.find((p) => p.id === "secrets");
const PAGE_ORDER = SETTINGS_PAGES.findIndex((p) => p.id === "secrets") * 100 + 50;

// The line under the hit: the secret names it matched, the sharing it matched, or what the vault holds.
function hintFor(v: VaultSummary, words: string[], names: string[]): string {
  const title = norm(`${projectName(v)} ${repoOf(v.id)}`);
  const matched = names.filter((n) => words.some((w) => !title.includes(w) && norm(n).includes(w)));
  if (matched.length) return `Has ${matched.slice(0, 3).join(", ")}${matched.length > 3 ? ` and ${matched.length - 3} more` : ""}`;
  const share = norm(SHARE_WORDS);
  if (words.some((w) => !title.includes(w) && share.includes(w))) {
    return v.shared ? `Shared with ${v.shared.org.name || "a workspace"}: who has it, Send to…` : "On this computer only: Share…";
  }
  return [repoOf(v.id), `${names.length} ${names.length === 1 ? "secret" : "secrets"}`].filter(Boolean).join(" · ");
}

export function vaultHits(words: string[], vaults: VaultSummary[]): ScoredHit[] {
  if (!PAGE || !words.length) return [];
  const out: ScoredHit[] = [];
  vaults.forEach((v, i) => {
    const names = [...new Set(v.secrets.map((s) => s.name))];
    const title = `${projectName(v)} ${repoOf(v.id) || v.label}`;
    const s = score(words, title, `${names.join(" ")} ${SHARE_WORDS} vault`);
    if (!s) return;
    out.push({ hit: { page: "secrets", title: projectName(v), pageLabel: PAGE.label, hint: hintFor(v, words, names), vault: v.id }, score: s, order: PAGE_ORDER + i });
  });
  return out;
}
