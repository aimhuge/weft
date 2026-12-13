// A vault another computer sent here for a repo with no project on this board (electron/vault-arrivals.cjs), and Set it
// up: clone the repo into a folder, Accept the vault (one Touch ID, the existing adopt), let Weft write .env.local, then
// open the repo's own welcome in the pane with a first card ready to run it. docs/architecture/teams-vault.md, "Receiving
// a vault on a computer without the repo".
import type { VaultJoin } from "./vault-shared";
import type { WriteBackResult } from "./vault-view";

export interface VaultArrival {
  vaultId: string;
  orgId: string;
  // owner/name.
  repo: string;
  // The computer that sent it, and whose.
  from: { device: string; person: string };
}

// "fotoflo/groovenfill was sent to this computer by MacBook-Air-3". Never "Mac": the receiver may be a PC.
export function arrivalText(a: VaultArrival): string {
  const who = a.from.device || a.from.person;
  return who ? `${a.repo} was sent to this computer by ${who}` : `${a.repo} was sent to this computer`;
}

// Where it clones by default: ~/dev/<name>, which the server expands (lib/clone-into.ts).
export function defaultFolder(repo: string): string {
  return `~/dev/${repo.split("/")[1] ?? repo}`;
}

// The join Accept takes, rebuilt from the arrival (the fingerprint isn't read by adopt).
export function joinOf(a: VaultArrival): VaultJoin {
  return { vaultId: a.vaultId, orgId: a.orgId, repo: a.repo, state: "granted", fingerprint: "", from: a.from };
}

export type SetupStep = "clone" | "accept" | "env" | "welcome" | "done";

export const SETUP_STEPS: { step: Exclude<SetupStep, "done">; label: string }[] = [
  { step: "clone", label: "Clone the repo" },
  { step: "accept", label: "Accept its secrets (Touch ID)" },
  { step: "env", label: "Write .env.local" },
  { step: "welcome", label: "Open its welcome and a first card" },
];

export interface SetupDeps {
  clone: (repo: string, folder: string) => Promise<string>;
  join: (folder: string, join: VaultJoin) => Promise<{ denied?: boolean; joined?: boolean }>;
  // Missing in a shell without .env.local writeback.
  writeBack?: (folder: string) => Promise<WriteBackResult>;
  welcome: (input: { folder: string; repo: string; from: string; envWritten: boolean }) => Promise<{ page: string; prompt: string; backend: string }>;
  createCard: (input: { title: string; prompt: string; cwd: string; page: string; backend: string }) => Promise<string>;
  openPane: (url: string) => void;
  openCard: (id: string) => void;
  progress: (step: SetupStep) => void;
}

export type SetupResult =
  | { done: true; folder: string; page: string; cardId: string; envWritten: boolean; envNote?: string }
  // Touch ID was cancelled: the repo is cloned and on the board, its 🔐 line still offers Accept.
  | { denied: true; folder: string };

// Each step in turn. A failing clone throws (its words say why: a private repo you can't reach, a folder in use).
export async function setUpArrival(a: VaultArrival, choice: { folder: string; writeEnv: boolean }, deps: SetupDeps): Promise<SetupResult> {
  deps.progress("clone");
  const folder = await deps.clone(a.repo, choice.folder);
  deps.progress("accept");
  const joined = await deps.join(folder, joinOf(a));
  if (joined.denied) return { denied: true, folder };
  deps.progress("env");
  const env = choice.writeEnv && deps.writeBack ? await deps.writeBack(folder) : null;
  const envWritten = Boolean(env && "written" in env);
  const envNote = env && "refused" in env ? env.refused : undefined;
  deps.progress("welcome");
  const from = a.from.device || a.from.person;
  const welcome = await deps.welcome({ folder, repo: a.repo, from, envWritten });
  const name = a.repo.split("/")[1] ?? a.repo;
  const cardId = await deps.createCard({ title: `▶️ Run ${name}`, prompt: welcome.prompt, cwd: folder, page: welcome.page, backend: welcome.backend });
  deps.openPane(welcome.page);
  deps.openCard(cardId);
  deps.progress("done");
  return { done: true, folder, page: welcome.page, cardId, envWritten, ...(envNote && { envNote }) };
}

// The toast when it's done.
export function setupText(repo: string, r: SetupResult): string {
  if ("denied" in r) return `Cloned ${repo} into ${r.folder}. Accept its secrets from 🔐 when you're ready.`;
  const env = r.envWritten ? ", .env.local written" : r.envNote ? `. .env.local not written: ${r.envNote}` : "";
  return `${repo} is set up in ${r.folder}${env}. Its first card is ready to run.`;
}
