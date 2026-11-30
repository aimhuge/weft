// The fetch client: a single `api` object with one method per server route, plus
// the XHR upload and audio transcribe helpers.

import { withCreateWiden } from "./widen-signer";
import type { AgentInfo, TeamRef, ThreadAgent } from "./agents";
import type { TagInfo, TagRow } from "./tags";
// The webhook, intake and clone shapes come from their own type-only modules, not from the server modules
// that hold them: naming a server module's type still makes Turbopack resolve that module (node:fs,
// node:child_process), and a browser chunk can't hold those — the board failed to compile.
import type { Webhook, WebhookInput, WebhookPatch } from "./webhook-types";
import type { WorkerDevGroup } from "./worker-dev-list";
import type { IntakeResult } from "./intake-types";
import type { CloneJob } from "./clone-progress-types";
import type { CloudSyncStatus } from "./cloud-sync-view";
import type { CardShareState, CardShareUpdate } from "./share-types";
import type { GithubStatus } from "./github-view";
import type { UploadedAttachment } from "@weft/client";
import type { BillingClientView } from "./client-bridge";
import type { CheckoutAnswer, UpgradeInterval, UpgradePlan } from "./billing/upgrade";
import type { CopilotPersona } from "./copilot-personas";
import type { WeftConnect } from "./blastcp-view";
import type { GogStatus } from "./gog-view";
import type { CustomTheme } from "./custom-theme";
import type { DictationSettingsView } from "./dictation-types";
import type {
  AccountProvider,
  AccountView,
  Backend,
  Card,
  CliStatus,
  Column,
  DevLauncher,
  DevServerStatus,
  Effort,
  GithubRepo,
  IssueWorkflow,
  LocalRepo,
  LoginView,
  MachineInfo,
  PermissionMode,
  Project,
  QuestionReply,
  RestartStatus,
  ServiceEntry,
  SettingsPatch,
  SettingsView,
  SkillInfo,
  SkillSetView,
  ThreadItem,
} from "./types";

export interface NewCardInput {
  // Left out, the server names the card from its prompt.
  title?: string;
  prompt: string;
  cwd: string;
  backend: Backend;
  // Left out, the server uses the default permission mode from settings.
  permissionMode?: PermissionMode;
  model?: string;
  effort?: Effort;
  // Tags to start with (lib/tags.ts); they count as yours.
  tags?: string[];
  // A git worktree of its own (docs/architecture/worktrees.md); left out, the shared folder.
  isolated?: boolean;
  // A quick question that settles in Done once answered (lib/ask-mode.ts).
  ask?: boolean;
  // The branch that worktree works on (lib/branch-name.ts); left out, its own weft/* branch.
  branch?: string;
  // Who the thread is (lib/agents.ts); left out, Builder.
  agent?: ThreadAgent;
  // A local page (file://) its pane opens on before the first turn (lib/host-api/card-create.ts).
  page?: string;
  start: boolean;
}

// Whose skill set: a project's, a card's or an agent's.
export type SkillSetWhere = { cwd: string } | { card: string } | { agent: string };

// The list after a share changes: every agent, your teams, and which teams each of yours is shared with.
export type AgentShares = { agents: AgentInfo[]; teams: TeamRef[]; shares: Record<string, string[]> };

// What Settings → Agents sends to make or edit one.
export type AgentDraft = Pick<AgentInfo, "name" | "emoji" | "tagline" | "soul">;

// A saved upload's answer is @weft/client's, so a transport can name it.
export type { UploadedAttachment };

// How long an upload waits for the server's reply once its bytes are sent.
export const UPLOAD_REPLY_MS = 60_000;

// Uploads a pasted or dropped file as-is. XHR rather than fetch, for upload progress (0 to 1).
function upload(file: Blob, name: string, onProgress?: (fraction: number) => void) {
  return new Promise<UploadedAttachment>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/attachments");
    xhr.setRequestHeader("x-weft-token", "1");
    xhr.setRequestHeader("x-filename", encodeURIComponent(name));
    xhr.setRequestHeader("content-type", file.type || "application/octet-stream");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.(e.loaded / e.total);
    };
    // The bytes are all sent; a server too busy to answer in a minute shouldn't leave it spinning forever.
    let waiting: ReturnType<typeof setTimeout> | undefined;
    xhr.upload.onload = () => {
      waiting = setTimeout(() => {
        xhr.abort();
        reject(new Error("Weft's server didn't answer in a minute. Remove it and paste again."));
      }, UPLOAD_REPLY_MS);
    };
    xhr.onloadend = () => clearTimeout(waiting);
    xhr.onload = () => {
      let data: { error?: string } & Partial<UploadedAttachment> = {};
      try {
        data = JSON.parse(xhr.responseText) as typeof data;
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300 && data.path) resolve(data as UploadedAttachment);
      else reject(new Error(data.error ?? `Upload failed (${xhr.status}).`));
    };
    xhr.onerror = () => reject(new Error("Upload failed."));
    xhr.send(file);
  });
}

// What a fetch that never reached the server says. The browser's own message is a bare "Failed to fetch"
// (Safari: "Load failed"), which tells the user nothing; the usual cause is Weft's server restarting.
export const UNREACHABLE = "Couldn't reach Weft's server. It may be restarting; try again in a moment.";

// fetch, with a dropped connection turned into UNREACHABLE. An abort is the caller's own doing and passes through.
async function send(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new Error(UNREACHABLE, { cause: err });
  }
}

// The reply's JSON body. A restarting dev server answers with an HTML error page; that is a failed call
// (the status says so), not a SyntaxError from the parser.
async function readJson<T>(res: Response): Promise<T & { error?: string }> {
  try {
    return (await res.json()) as T & { error?: string };
  } catch {
    if (res.ok) throw new Error("Weft's server sent a reply that isn't JSON.");
    return {} as T & { error?: string };
  }
}

// The reply's body, or the server's error (else the status) thrown.
async function reply<T>(res: Response): Promise<T & { error?: string }> {
  const data = await readJson<T>(res);
  if (!res.ok) throw new Error(data.error ?? (res.statusText || `Request failed (${res.status}).`));
  return data;
}

// A theme around your own picture (app/api/themes): multipart, so the browser sets the boundary.
async function themeFromPicture(prompt: string, picture: File) {
  const form = new FormData();
  form.set("prompt", prompt);
  form.set("picture", picture);
  const res = await send("/api/themes", { method: "POST", headers: { "x-weft-token": "1" }, body: form });
  return reply<{ id: string; card: Card }>(res);
}

async function transcribe(audio: Blob, lang?: string) {
  const res = await send(`/api/transcribe${lang ? `?lang=${encodeURIComponent(lang)}` : ""}`, {
    method: "POST",
    headers: { "x-weft-token": "1", "content-type": audio.type || "audio/webm" },
    body: audio,
  });
  return (await reply<{ text?: string }>(res)).text ?? "";
}

export async function call<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await send(url, {
    method,
    headers: { "content-type": "application/json", "x-weft-token": "1" },
    body: body === undefined ? undefined : JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });
  return reply<T>(res);
}

export const api = {
  list: () => call<{ cards: Card[]; home: string; roots: Record<string, string> }>("GET", "/api/cards"),
  // A thread in a worker project has no card here: the answer names the worker it went to (start.worker).
  // A new thread with an agent on a worker carries a Touch ID approval for it (lib/widen-signer.ts withCreateWiden).
  create: async (input: NewCardInput) => call<{ card: Card; start?: { started: boolean; at?: number; worker?: string; cardId?: string } }>("POST", "/api/cards", await withCreateWiden(input)),
  move: (id: string, column: Column) => call<{ card: Card }>("PATCH", `/api/cards/${id}`, { column }),
  // Re-points a card at another folder (the list view's folder picker); the server refuses a busy card.
  setCwd: (id: string, cwd: string) => call<{ card: Card }>("PATCH", `/api/cards/${id}`, { cwd }),
  reorder: (id: string, before: string | null) => call<{ card: Card }>("PATCH", `/api/cards/${id}`, { before }),
  rename: (id: string, title: string) => call<{ card: Card }>("PATCH", `/api/cards/${id}`, { title }),
  setMode: (id: string, permissionMode: PermissionMode) => call<{ card: Card }>("PATCH", `/api/cards/${id}`, { permissionMode }),
  // A new soul: the card's CLI ends and its next turn resumes the conversation under it (lib/agents.ts).
  setAgent: (id: string, agent: ThreadAgent) => call<{ card: Card }>("PATCH", `/api/cards/${id}`, { agent }),
  // Settings → Agents (lib/agent-store.ts): every agent, and yours to make, edit, delete or (built-ins) reset.
  agents: () => call<{ agents: AgentInfo[]; projects: Record<string, string>; teams: TeamRef[]; shares: Record<string, string[]> }>("GET", "/api/agents"),
  // Share one of your agents with a team, or stop (docs/architecture/agents.md "Team agents").
  shareAgent: (id: string, org: string) => call<AgentShares>("POST", `/api/agents/${encodeURIComponent(id)}/share`, { org }),
  unshareAgent: (id: string, org: string) => call<AgentShares>("DELETE", `/api/agents/${encodeURIComponent(id)}/share`, { org }),
  // A project's default agent; null puts it back on Builder.
  setProjectAgent: (cwd: string, agent: string | null) => call<{ projects: Record<string, string> }>("PUT", "/api/agents", { cwd, agent }),
  createAgent: (agent: AgentDraft) => call<{ agent: AgentInfo }>("POST", "/api/agents", agent),
  updateAgent: (id: string, agent: AgentDraft) => call<{ agent: AgentInfo }>("PATCH", `/api/agents/${encodeURIComponent(id)}`, agent),
  deleteAgent: (id: string) => call<{ ok: true }>("DELETE", `/api/agents/${encodeURIComponent(id)}`),
  resetAgent: (id: string) => call<{ agent: AgentInfo; from: "github" | "shipped" }>("POST", `/api/agents/${encodeURIComponent(id)}/reset`),
  // A thread that writes an agent's soul (lib/agent-author.ts): the card comes back, already running.
  authorAgent: (input: { what: string; cwd?: string; backend?: Backend }) =>
    call<{ card: Card; start: { started: boolean; at?: number } }>("POST", "/api/agents/author", input),
  // The new thread that designs an agent (lib/agent-thread.ts): the card comes back, already running,
  // with the brief page as its pane.
  designAgent: (input: { project: string; job: string; backend?: Backend }) =>
    call<{ card: Card; start: { started: boolean; at?: number } }>("POST", "/api/agents/design", input),
  archive: (id: string, archived: boolean) => call<{ card: Card }>("PATCH", `/api/cards/${id}`, { archived }),
  // ★ and tags. Tags are normalized on the server, become yours (tagsBy "user"), and new ones join the catalog.
  mark: (id: string, patch: { starred?: boolean; tags?: string[]; ask?: false }) => call<{ card: Card }>("PATCH", `/api/cards/${id}`, patch),
  // The Share… dialog: the card's share link, or why it can't have one yet (lib/card-share.ts).
  getShare: (id: string) => call<CardShareState>("GET", `/api/cards/${id}/share`),
  setShare: (id: string, update: CardShareUpdate) => call<CardShareState>("PUT", `/api/cards/${id}/share`, update),
  // The tag catalog (lib/tag-store.ts): every tag with its colour, description and card count, by name.
  tags: () => call<{ tags: TagRow[] }>("GET", "/api/tags"),
  createTag: (name: string, color?: string, description?: string) => call<{ tag: TagInfo }>("POST", "/api/tags", { name, color, description }),
  // rename gives it a new name on every card (merging into a tag that already has it).
  updateTag: (name: string, patch: { rename?: string; color?: string; description?: string }) =>
    call<{ tag: TagInfo }>("PATCH", "/api/tags", { name, ...patch }),
  deleteTag: (name: string) => call<{ ok: true }>("DELETE", "/api/tags", { name }),
  setStarred: (id: string, starred: boolean) => call<{ card: Card }>("PATCH", `/api/cards/${id}`, { starred }),
  // The card's "Broke Weft" mark (lib/crash-blame.ts): what the board saw break, and × on the chip.
  reportBreak: (report: { kind: "build" | "reload"; at?: number; file?: string }) => call<{ card: { id: string } | null }>("POST", "/api/broke", report),
  clearBreak: (id: string) => call<{ card: Card }>("PATCH", `/api/cards/${id}`, { broke: null }),
  setTags: (id: string, tags: string[]) => call<{ card: Card }>("PATCH", `/api/cards/${id}`, { tags }),
  // The user granted read access to a path outside the project. Persists on the card, where the live
  // session's folder guard reads it, so the in-flight turn can keep reading.
  // "Always allow" on an outside-folder prompt: every card may use it (lib/folder-guard.ts).
  allowFolder: (folder: string) => call("POST", "/api/folders", { folder }),
  // Settings → Security's trusted-folders row: take a folder back out, so threads ask about it again.
  unallowFolder: (folder: string) => call<{ ok: true }>("DELETE", "/api/folders", { folder }),
  allowSafeSql: (id: string) => call<{ card: Card }>("PATCH", `/api/cards/${id}`, { safeSql: true }),
  setReadScope: (id: string, path: string) => call<{ card: Card }>("PATCH", `/api/cards/${id}`, { readScope: path }),
  remove: (id: string) => call("DELETE", `/api/cards/${id}`),
  send: (id: string, text: string) => call<{ card: Card }>("POST", `/api/cards/${id}/messages`, { text }),
  // A stopped or failed card's Restart: its last message again, in a fresh CLI.
  restart: (id: string) => call<{ card: Card }>("POST", `/api/cards/${id}/messages`, { restart: true }),
  // Replaces your last message and the turn it started, stopping that turn if it's running.
  editLast: (id: string, text: string) => call<{ card: Card }>("POST", `/api/cards/${id}/messages`, { text, edit: true }),
  // Sends text to the thread at `at` (unix ms), even if Weft was closed then (it goes on the next start).
  schedule: (id: string, text: string, at: number) => call<{ card: Card }>("POST", `/api/cards/${id}/scheduled`, { text, at }),
  unschedule: (id: string, messageId: string) => call("DELETE", `/api/cards/${id}/scheduled`, { messageId }),
  // pendingId is the request the user saw; the server refuses the answer if another is in front.
  // reply: a question's notes, or "Chat about this" instead of answers. auth: main's signature after Touch ID, which an
  // Allow on a vault, skip-permissions or agent-config ask needs (lib/local-approve.ts).
  answer: (id: string, allow: boolean, answers?: Record<string, string>, pendingId?: string, reply?: QuestionReply, auth?: object) =>
    call("POST", `/api/cards/${id}/permission`, { allow, answers, pendingId, ...reply, ...(auth ? { auth } : {}) }),
  // Wait on a symbol-claim prompt: Weft answers it once the card holding that code lets go.
  waitPermission: (id: string, pendingId: string) => call("POST", `/api/cards/${id}/permission`, { wait: true, pendingId }),
  putFirst: (id: string, pendingId: string) => call("POST", `/api/cards/${id}/permission`, { first: true, pendingId }),
  // Others first: the card holding the code goes ahead, and this card waits for it (lib/precedence.ts).
  putHolderFirst: (id: string, pendingId: string) => call("POST", `/api/cards/${id}/permission`, { otherFirst: true, pendingId }),
  stop: (id: string) => call("POST", `/api/cards/${id}/stop`),
  // The task strip's Stop: ends one subagent or background command (lib/task-stop.ts).
  stopTask: (id: string, taskId: string) => call<{ ok: true }>("POST", `/api/cards/${id}/tasks/${encodeURIComponent(taskId)}/stop`),
  // "!" in the reply box: runs a shell command in the card's folder (lib/shell.ts).
  shell: (id: string, command: string) => call<{ ok: true }>("POST", `/api/cards/${id}/shell`, { command }),
  // "Send fresh" on a cold-cache card: a new session in the same card, from a brief of the thread (lib/splice.ts).
  fresh: (id: string, message: string) => call<{ ok: true }>("POST", `/api/cards/${id}/fresh`, { message }),
  // Stops the Claude CLI that has a picked-up session open in another app.
  release: (id: string) => call<{ stopped: number }>("POST", `/api/cards/${id}/release`),
  // Flips a card's CLI, or with model picks one of its models (same CLI: no new session). replay=true re-sends the last user message (the rate-limit escape hatch).
  switchBackend: (id: string, backend: Backend, replay = false, model?: string) =>
    call<{ card: Card }>("POST", `/api/cards/${id}/switch-backend`, { backend, replay, model }),
  // First-message-failed banner: rerun the card's last user message on a different model
  // (lib/backend-switch.ts rerunOnModel), starting a fresh session of the same CLI.
  rerunModel: (id: string, model: string) =>
    call<{ card: Card }>("POST", `/api/cards/${id}/rerun-model`, { model }),
  // Delete the card: ends the session and removes it from the board.
  deleteCard: (id: string) => call<{ ok: true }>("DELETE", `/api/cards/${id}`),
  // Column-level "Switch all to <other>". Busy cards come back in `pending` so the column can
  // confirm with the user before retrying.
  switchBackends: (ids: string[], backend: Backend) =>
    call<{ switched: string[]; failed: { id: string; error: string }[]; pending: string[] }>(
      "POST",
      "/api/cards/switch-backend",
      { ids, backend },
    ),
  devStatus: (id: string) => call<{ status: DevServerStatus }>("GET", `/api/cards/${id}/dev`),
  devAction: (id: string, action: "start" | "restart" | "stop") =>
    call<{ status: DevServerStatus }>("POST", `/api/cards/${id}/dev`, { action }),
  // The rail's Services drawer: every process Weft spawned (thread CLIs, dev servers, terminals), with CPU and memory.
  // footprint: also read each dev server's real memory (a `top`, ~0.4 s), which the drawer asks for only while open.
  services: (footprint = false) => call<{ services: ServiceEntry[]; launchers?: DevLauncher[]; workers?: WorkerDevGroup[]; machine?: MachineInfo }>("GET", footprint ? "/api/services?footprint=1" : "/api/services"),
  launchDev: (cwd: string, command: string) => call<{ ok: true; result: "started" | "restarted"; id: string }>("POST", "/api/services", { action: "launch", cwd, command }),
  serviceAction: (body: { action: "kill"; id?: string; pid?: number } | { action: "restart" | "keep"; id: string }) =>
    call<{ ok: true }>("POST", "/api/services", body),
  copilot: () => call<{ card: Card }>("GET", "/api/copilot"),
  resetCopilot: () => call<{ card: Card }>("POST", "/api/copilot/reset"),
  // Switching persona starts a new chat (lib/copilot.ts setCopilotPersona).
  copilotPersona: (persona: CopilotPersona) => call<{ card: Card }>("POST", "/api/copilot/persona", { persona }),
  copilotCheckIns: () => call<{ on: boolean }>("GET", "/api/copilot/check-ins"),
  setCopilotCheckIns: (on: boolean) => call<{ on: boolean }>("POST", "/api/copilot/check-ins", { on }),
  copilotSuggestions: () => call<{ chips: { text: string; cardId?: string; project?: string; covers?: string[] }[]; covers: string[] }>("GET", "/api/copilot/suggestions"),
  copilotChipClicked: (text: string) => call<{ ok: true }>("POST", "/api/copilot/suggestions", { text }),
  // Restart when idle (lib/restart-when-idle.ts): nothing new starts, and Weft restarts once the running turns end.
  restartStatus: () => call<RestartStatus>("GET", "/api/restart"),
  restartWhenIdle: () => call<RestartStatus>("POST", "/api/restart", {}),
  cancelRestart: () => call<RestartStatus>("DELETE", "/api/restart"),
  settings: () => call<SettingsView>("GET", "/api/settings"),
  // Themes you prompted up (lib/custom-themes.ts), and starting the thread that paints a new one.
  themes: () => call<{ themes: CustomTheme[] }>("GET", "/api/themes"),
  createTheme: (prompt: string) => call<{ id: string; card: Card }>("POST", "/api/themes", { prompt }),
  themeFromPicture,
  saveSettings: (patch: SettingsPatch) => call<SettingsView>("PATCH", "/api/settings", patch),
  addProject: (path: string) => call<{ path: string; projects: Project[] }>("POST", "/api/projects", { path }),
  newProject: (parent: string, name: string) =>
    call<{ path: string; projects: Project[] }>("POST", "/api/projects/new", { parent, name }),
  // The project menu's Re-seed Backlog (lib/project-seed-run.ts): parks starter cards again, says how many.
  seedProject: (path: string) => call<{ added: number }>("POST", "/api/projects/seed", { path }),
  removeProject: (path: string) => call<{ projects: Project[] }>("DELETE", "/api/projects", { path }),
  // Pin or hide a project in the bar (its right-click menu, components/project-menu-handler.ts).
  markProject: (path: string, marks: { pinned?: boolean; hidden?: boolean }) =>
    call<{ projects: Project[] }>("PATCH", "/api/projects", { path, ...marks }),
  // Add a folder to a project, or take one off: its threads work there as in the project (lib/project-folders.ts).
  setProjectFolder: (path: string, folder: string, on: boolean) =>
    call<{ projects: Project[] }>("PATCH", "/api/projects", { path, folder, on }),
  loginStatus: () => call<{ status: Record<Backend, CliStatus>; runs: LoginView[] }>("GET", "/api/login"),
  login: (backend: Backend, action: "start" | "input" | "cancel" | "terminal", text?: string, signal?: AbortSignal) =>
    call<{ login: LoginView | null }>("POST", "/api/login", { backend, action, text }, signal),
  // Settings → Connectors → Google Workspace (lib/gog.ts).
  gogStatus: () => call<GogStatus>("GET", "/api/connectors/gog"),
  gog: (body: { action: "credentials"; json: string } | { action: "add"; email: string; readonly?: boolean; via?: "weft" | "own" } | { action: "cancel" } | { action: "remove"; email: string; client?: string }) =>
    call<GogStatus>("POST", "/api/connectors/gog", body),
  // Starts a CLI ahead of time: a card's own, or a spare in a project folder.
  warm: (body: { cardId?: string; cwd?: string; backend?: Backend }) => call<{ ok: true }>("POST", "/api/warm", body),
  // A project opened: its .env files, code's keys and webhook routes into 🔐 and 🪝 (lib/project-intake.ts).
  intake: (folder: string) => call<IntakeResult & { text: string | null }>("POST", "/api/projects/intake", { folder }),
  // The splash page the browser pane shows beside the New thread dialog.
  newThreadPage: () => call<{ url: string }>("POST", "/api/new-thread-page", {}),
  // Prompts the user wrote, in cards on the board. Matched words in each snippet sit between \u0001 and \u0002.
  searchPrompts: (q: string) =>
    call<{ hits: { cardId: string; at: number; snippet: string }[]; indexing: boolean }>("GET", `/api/search?q=${encodeURIComponent(q)}`),
  thread: (id: string) => call<{ items: ThreadItem[] }>("GET", `/api/cards/${id}/thread`),
  // Weft's skills and yours; with cwd, that folder's too.
  skills: (cwd?: string) =>
    call<{ skills: SkillInfo[] }>("GET", `/api/skills${cwd ? `?cwd=${encodeURIComponent(cwd)}` : ""}`),
  // A project's skill set, or a card's, and turning one skill or plugin on or off there (lib/skill-sets.ts).
  skillSet: (where: SkillSetWhere) => {
    const [[key, value]] = Object.entries(where) as [[string, string]];
    return call<SkillSetView>("GET", `/api/skills/set?${key}=${encodeURIComponent(value)}`);
  },
  setSkill: (where: SkillSetWhere, name: string, on: boolean) => call<SkillSetView>("PUT", "/api/skills/set", { ...where, name, on }),
  uploadAttachment: upload,
  dictation: () => call<{ available: boolean; reason?: string; model?: string }>("GET", "/api/transcribe"),
  transcribe,
  dictationSettings: () => call<DictationSettingsView>("GET", "/api/transcribe/settings"),
  setDictationSettings: (patch: { language?: string; advanced?: boolean; vocabulary?: string; sounds?: boolean }) =>
    call<DictationSettingsView>("PATCH", "/api/transcribe/settings", patch),
  repos: (fresh = false) => call<{ repos: LocalRepo[] }>("GET", `/api/repos${fresh ? "?fresh=1" : ""}`),
  githubRepos: (fresh = false) => call<{ repos: GithubRepo[] }>("GET", `/api/repos/github${fresh ? "?fresh=1" : ""}`),
  // Your Weft account (lib/account.ts). signIn returns the provider's page to open in the system browser.
  account: () => call<AccountView>("GET", "/api/account"),
  signIn: (provider: AccountProvider, next?: string) =>
    call<{ url: string }>("POST", "/api/account", { action: "oauth", provider, ...(next ? { next } : {}) }),
  magicLink: (email: string) => call<{ ok: true }>("POST", "/api/account", { action: "email", email }),
  signOut: () => call<{ ok: true }>("POST", "/api/account", { action: "signout" }),
  // Revokes every session the account holds, on every device (needs Weft's own window).
  signOutEverywhere: () => call<{ ok: true }>("POST", "/api/account", { action: "signout-everywhere" }),
  // The signed-in user's billing status (lib/billing-client.ts); null when signed out, { error } on a failure.
  billingStatus: () => call<BillingClientView>("GET", "/api/account/billing"),
  // A Stripe Checkout for the workspace (the upgrade dialog): its url goes to the system browser.
  billingCheckout: (plan: UpgradePlan, interval: UpgradeInterval) =>
    call<CheckoutAnswer>("POST", "/api/account/billing/checkout", { plan, interval }),
  cloneRepo: (fullName: string) => call<{ path: string; projects: Project[] }>("POST", "/api/repos/clone", { fullName }),
  // How far that clone has got, polled while it runs (lib/clone-progress.ts).
  cloneProgress: (fullName: string) => call<CloneJob | null>("GET", `/api/repos/clone?fullName=${encodeURIComponent(fullName)}`),
  // A folder's open GitHub issues as cards, now and every 5 minutes after (lib/github-issues.ts).
  importIssues: (folder: string) =>
    call<{ folder: string; added: number; updated: number; archived: number }>("POST", "/api/github/issues", { folder }),
  stopIssues: (folder: string) => call<{ folders: string[] }>("DELETE", "/api/github/issues", { folder }),
  // Where that folder's cards land and how a "run" card works: the landing, the validation skill and
  // the agent (lib/issue-landing.ts).
  setIssueWorkflow: (folder: string, workflow: IssueWorkflow) =>
    call<{ folder: string; workflow: IssueWorkflow }>("PATCH", "/api/github/issues", { folder, ...workflow }),
  // A webhook on the folder's repo, relayed by Weft's Supabase, so its issues sync within seconds (lib/github-hooks.ts).
  addHook: (folder: string) => call<{ repo: string }>("POST", "/api/github/hooks", { folder }),
  removeHook: (folder: string) => call<{ ok: true }>("DELETE", "/api/github/hooks", { folder }),
  // Live pull from Vercel: a team webhook relayed by Weft's Supabase pulls new env variables into the vault (lib/vercel-hooks.ts).
  // The BlastCP drawer's "Connect with your Weft account" (lib/blastcp-auto.ts): main swaps the Weft sign-in for a BlastCP one.
  connectBlastcpWithWeft: () => call<WeftConnect>("POST", "/api/blastcp"),
  vercelHooks: () => call<{ signedIn: boolean; teams: string[] }>("GET", "/api/vercel/hooks"),
  addVercelHook: (folder: string) => call<{ team: string }>("POST", "/api/vercel/hooks", { folder }),
  removeVercelHook: (folder: string) => call<{ ok: true }>("DELETE", "/api/vercel/hooks", { folder }),
  // The GitHub drawer: who gh is signed in as, and each folder's repo and issue sync (lib/github-status.ts).
  github: (folders: string[]) => call<GithubStatus>("GET", `/api/github?${new URLSearchParams(folders.map((f) => ["folder", f]))}`),
  // The Settings → Sync page (lib/use-cloud-sync.ts): opt-in folders and the live flush status.
  cloudSync: () => call<{ folders: string[]; teams?: Record<string, string>; status: CloudSyncStatus }>("GET", "/api/cloud-sync"),
  cloudSyncSetFolder: (folder: string, on: boolean) => call<{ folder: string; on: boolean; folders: string[]; status: CloudSyncStatus }>("POST", "/api/cloud-sync", { folder, on }),
  // A project's "Run on This Mac / Run on Worker" in its right-click menu (lib/worker-handoff.ts).
  workerFolders: () => call<{ folders: string[] }>("GET", "/api/workers?folders=1"),
  setWorkerFolder: (folder: string, on: boolean) => call<{ folders: string[]; worker?: string }>("POST", "/api/workers", { action: "folder", folder, on }),
  // A project menu's pull of a Weft Worker's uncommitted work into this Mac's checkout (lib/wip-pull.ts); `note` is the toast.
  // A Mac's `from` carries its signed ask (lib/mac-twins.ts signMacAsk); a worker's none.
  pullWip: (folder: string, from: string, ask?: { origin: string; mac: string; widen: unknown }) => call<{ note: string }>("POST", "/api/wip", { folder, from, ...ask }),
  cloudSyncNow: () => call<{ status: CloudSyncStatus }>("POST", "/api/cloud-sync", { sync: true }),
  // The 🪝 drawer: each folder's webhooks, and a public relay URL for one (lib/webhooks.ts; signedIn: the relay needs a Weft account).
  webhooks: (folders: string[]) => call<{ hooks: Webhook[]; signedIn: boolean }>("GET", `/api/webhooks?${new URLSearchParams(folders.map((f) => ["folder", f]))}`),
  addWebhook: (input: WebhookInput) => call<{ hook: Webhook; existed: boolean }>("POST", "/api/webhooks", input),
  // A Weft Worker's webhook answers with no hook (the worker republishes its list) and maybe `queued`.
  updateWebhook: (id: string, patch: WebhookPatch) => call<{ hook?: Webhook; queued?: true }>("PATCH", `/api/webhooks/${id}`, patch),
  removeWebhook: (id: string) => call<{ ok: true }>("DELETE", `/api/webhooks/${id}`),
  relayWebhook: (id: string) => call<{ hook: Webhook }>("POST", `/api/webhooks/${id}/relay`),
  unrelayWebhook: (id: string) => call<{ hook: Webhook }>("DELETE", `/api/webhooks/${id}/relay`),
};
