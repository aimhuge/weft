import { createConnection } from "node:net";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import type { DevServerStatus } from "./types";
import { cliEnv } from "./env";
import { recordExplore } from "./explore";
import { restartTarget, weftProcess } from "./restart-guard";
import { devSecrets } from "./secret-run";
import { getCard } from "./store";
import { forgetGroup, ledgerFile, recordGroup } from "./dev-groups";
import { isolatedPort, withPort } from "./worktree-port";
import { runs, type Run } from "./devserver-runs";

// The registry and the shape of a run live in lib/devserver-runs.ts, so a reader that only needs
// "is this card's dev server up?" doesn't have to import this module's process machinery. They're
// re-exported here: every importer of ./devserver already knows this path.
export { runs, type Run };

const g = globalThis as unknown as { __weftDevExit?: boolean };

export const LOG_LIMIT = 4000;


// A dev server busy compiling answers late, not never; a server that's down refuses at once, so this only waits on a hung one.
const PROBE_TIMEOUT_MS = 5000;

// Anything that answers HTTP counts as up, a 404 or redirect included.
export async function reachable(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

// A Services refresh asks about both live runs and every command in every open
// folder. Share the same socket across rows. Only explicit readiness checks
// (start and review) should make a local framework compile and render a page.
const pending = new Map<string, Promise<boolean>>();

export function listening(raw: string): Promise<boolean> {
  const url = URL.parse(raw);
  if (!url || !["http:", "https:"].includes(url.protocol)) return Promise.resolve(false);
  const host = url.hostname === "[::1]" ? "::1" : url.hostname;
  const local = ["localhost", "127.0.0.1", "::1", "0.0.0.0"].includes(host);
  const key = local ? url.origin : url.href;
  const current = pending.get(key);
  if (current) return current;
  const check = local ? portOpen(host, Number(url.port || (url.protocol === "https:" ? 443 : 80))) : reachable(raw);
  const result = check.finally(() => pending.delete(key));
  pending.set(key, result);
  return result;
}

function portOpen(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const finish = (up: boolean) => {
      socket.destroy();
      resolve(up);
    };
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
    socket.setTimeout(1000, () => finish(false));
  });
}

export async function devStatus(cardId: string, url?: string, check = reachable): Promise<DevServerStatus> {
  const run = runs.get(cardId);
  const probe = url ?? run?.url;
  const up = probe ? await check(probe) : false;
  const state = !run ? (up ? "running" : "stopped") : run.exited ? (run.failed ? "failed" : "stopped") : up ? "running" : "starting";
  return { state, command: run?.command, reachable: up, log: run?.log.trim().split("\n").slice(-12).join("\n") ?? "" };
}

export function stopDev(cardId: string) {
  const run = runs.get(cardId);
  if (!run) return;
  runs.delete(cardId);
  signalGroup(run);
}

// After 30 idle minutes (lib/dev-idle-loop.ts): ends the server but keeps its run, marked, so the Services drawer still
// lists it with Start, and mcp__devservers__start or the review tour's dev command starts it again.
export function idleStop(cardId: string) {
  const run = runs.get(cardId);
  if (!run || run.exited) return;
  run.idleStopped = true;
  run.log = `${run.log}\nStopped by Weft after 30 minutes with no visitors; it starts again on demand.`.slice(-LOG_LIMIT);
  signalGroup(run);
}

// The group's leader exited. Whatever it started is the server nobody can see or stop any more (the secret-env
// leader dying left a `next dev` running under PID 1), so it goes too. The ledger keeps the group until it's gone,
// so a group that outlives this server is reaped by the next one (lib/dev-groups.ts).
function endOrphanedGroup(pgid: number) {
  try {
    process.kill(-pgid, "SIGTERM");
  } catch {
    forgetGroup(ledgerFile(), pgid);
  }
}

function signalGroup(run: Run) {
  if (run.exited) return;
  // The shell leads a process group, so one signal takes down the server and whatever it spawned.
  try {
    if (run.child.pid === undefined) run.child.kill("SIGTERM");
    else process.kill(-run.child.pid, "SIGTERM");
  } catch {
    run.child.kill("SIGTERM");
  }
}

// With a vault for the folder, the server gets its development values in its env (lib/secret-run.ts), never
// this server's or a thread's; the user approves the command the first time. An isolated card's server gets a port of
// its own (lib/worktree-port.ts); the url it answers on comes back, moved to that port.
export async function startDev(cardId: string, command: string, cwd: string, title?: string, givenUrl?: string): Promise<{ url?: string; port?: number }> {
  const refused = startsWeft(command, cwd);
  if (refused) throw new Error(refused);
  const port = await isolatedPort(getCard(cardId), command);
  const url = withPort(givenUrl, port);
  const existing = runs.get(cardId);
  if (existing && !existing.exited && !existing.idleStopped && existing.command === command) return { url: existing.url ?? url, port };
  const { launch, note } = await devSecrets(cardId, command, cwd, title);
  stopDev(cardId);
  // cliEnv() drops the pane's control-server token, which a dev server has no use for.
  const env = { ...cliEnv(), ...launch?.env, ...(port ? { PORT: String(port) } : {}) };
  // (A plain start ignores stdin, so its stdin is null; only the secrets launch writes to it.)
  // Without the vault launch, parse the command into argv and spawn without a shell so a
  // launcher the user picked from the project files (lib/dev-commands.ts) never travels through
  // a shell. The vault launch path already takes a structured { bin, args } from secret-run.
  const child = (
    launch
      ? spawn(launch.bin, launch.args, { cwd, env, detached: true, stdio: ["pipe", "pipe", "pipe"] })
      : spawnPlainCommand(command, { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] })
  ) as ChildProcessWithoutNullStreams;
  if (launch) child.stdin.end(launch.stdin);
  const run: Run = { child, command, cwd, ...(url && { url }), ...(title && { title }), startedAt: Date.now(), log: launch ? `With vault secrets: ${launch.names.join(", ")}\n` : note ? `${note}\n` : "", exited: false, failed: false };
  watchRun(cardId, run, child);
  runs.set(cardId, run);
  void recordExplore("devserver");
  return { url, port };
}

// Keeps the run's log and state in step with its process, and notes its process group in the ledger until it's gone.
function watchRun(cardId: string, run: Run, child: ChildProcessWithoutNullStreams) {
  const collect = (chunk: Buffer) => {
    run.log = (run.log + chunk.toString()).slice(-LOG_LIMIT);
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  child.on("error", (err) => {
    run.log += `\n${err.message}`;
    run.exited = run.failed = true;
  });
  const pgid = child.pid;
  if (pgid) recordGroup(ledgerFile(), { pgid, startedAt: run.startedAt, command: run.command, owner: process.pid });
  child.on("exit", (code) => {
    run.exited = true;
    run.failed = code !== 0 && code !== null && runs.get(cardId) === run;
    if (pgid) endOrphanedGroup(pgid);
  });
}

// Why a command can't start here, or null. Weft's own folder is the board itself: its dev script frees the board's
// port first, so a second one kills the server every card runs on (2026-10-23: one card's `mcp__devservers__start
// pnpm dev` restarted Weft seven times in half an hour). Bash has lib/restart-guard.ts; every way in here
// (the devservers tool, a review tour, the Services drawer's Start) comes through startDev.
export function startsWeft(command: string, cwd: string, weft = weftProcess()): string | null {
  const target = restartTarget(command, cwd, weft);
  if (!target) return null;
  const at = weft.port ? ` at http://127.0.0.1:${weft.port}` : "";
  return `Won't start \`${command}\` in ${cwd}: it would stop Weft itself (${target}). This folder's dev server is the board you're on${at}, already running; there's nothing to start.`;
}

// Splits a launcher command into argv and spawns it without a shell. Dev commands Weft detects
// (lib/dev-commands.ts) are simple launchers ("pnpm dev", "bin/rails server", "make dev") and
// don't carry shell metacharacters; if a project ships one that does, the launch is refused
// rather than silently falling back to a shell, so the L-4 narrowing sticks. Quotes are
// respected so a script body like `node -e "console.log('hi')"` still parses if a future
// detector ever produces one (none does today).
const SHELL_META = /[|&;<>`$(){}\\]/;
function spawnPlainCommand(command: string, opts: Parameters<typeof spawn>[2] & { cwd: string; env: NodeJS.ProcessEnv }) {
  if (SHELL_META.test(command)) {
    // Refuse the shell: write a clear error to stderr and run `false` so the run's exit handler
    // marks it failed. The user sees the reason in the Services drawer's log.
    return spawnWithError(opts, `Won't run dev command through a shell: ${command}`);
  }
  const argv = splitCommand(command);
  if (argv.length === 0) return spawnWithError(opts, `Empty dev command.`);
  const bin = argv[0];
  if (!bin) return spawnWithError(opts, `Empty dev command.`);
  return spawn(bin, argv.slice(1), { ...opts, shell: false });
}

// Returns a ChildProcess that immediately writes an error to stderr and exits non-zero. The
// drawer's log + the "failed" marker come from the same hooks a real run would feed.
function spawnWithError(opts: Parameters<typeof spawn>[2] & { cwd: string; env: NodeJS.ProcessEnv }, message: string) {
  // shell:false so the message doesn't get interpreted, and /bin/sh on macOS is the fallback
  // when echo is missing.
  return spawn("/bin/sh", ["-c", `echo ${shellEscape(message)} 1>&2; exit 1`], { ...opts, shell: false });
}

// Wraps a string in single quotes, escaping any embedded single quote, so a /bin/sh -c call
// above can pass the message through without shell expansion eating the punctuation.
function shellEscape(message: string): string {
  return `'${message.replace(/'/g, "'\\''")}'`;
}

// Splits a command string into argv, honouring single and double quotes. Unquoted text is split
// on whitespace; quoted text is kept as a single argv even when it contains spaces. No backslash
// escapes (shell metacharacters are refused above before this runs).
export function splitCommand(command: string): string[] {
  const out: string[] = [];
  let current = "";
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i] as string;
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && (ch === " " || ch === "\t")) {
      if (current) {
        out.push(current);
        current = "";
      }
      continue;
    }
    current += ch;
  }
  if (current) out.push(current);
  return out;
}

// Stop the card's current run, then start it again with the same command/cwd/url/title. No-op when
// the card has no server right now.
export async function restartDev(cardId: string) {
  const run = runs.get(cardId);
  if (!run) return;
  const { command, cwd, url, title } = run;
  stopDev(cardId);
  await startDev(cardId, command, cwd, title, url);
  const next = runs.get(cardId);
  if (next && next !== run) next.restarts = (run.restarts ?? 0) + 1;
}

// Servers Weft started shouldn't outlive it.
if (!g.__weftDevExit) {
  g.__weftDevExit = true;
  process.on("exit", () => {
    for (const id of [...runs.keys()]) stopDev(id);
  });
}
