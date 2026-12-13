import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeFileAtomic } from "./atomic-write";

// A ledger of the process groups card dev servers run in (lib/devserver.ts), so a Weft that ended without its exit
// hook still has its servers ended by the next one. On 2026-12-13 a Weft restart left a card's `next dev` (1.8 GB)
// running under PID 1: its secret-env leader was gone but the group lived on, on a Mac already deep in swap. The
// exit hook only runs on a clean process.exit; a SIGKILL, a crash or Next's SIGTERM waiting forever on server.close()
// skip it. The ledger survives all of those, and the next server's startup (instrumentation.ts) reaps what it names.

export interface DevGroup {
  pgid: number;
  // When Weft spawned the group's leader (ms), to tell our leader from a process that later got the same pid.
  startedAt: number;
  command: string;
  // The Weft server that started it. A group whose server is still running is that server's to end, not ours.
  owner?: number;
}

// How far a leader's start time may sit from when we spawned it and still be ours (ps rounds to the second).
export const START_SLACK_MS = 10_000;
// How long a reaped group gets after SIGTERM before SIGKILL.
export const REAP_GRACE_MS = 3_000;

// Beside board.json (lib/store.ts DATA_DIR), read when used so a test's WEFT_DATA sandbox applies.
export function ledgerFile(dataDir = process.env.WEFT_DATA || path.join(os.homedir(), ".weft")) {
  return path.join(dataDir, "dev-groups.json");
}

// Never pgid 0 or 1: kill(-0) is our own group and kill(-1) is every process we may signal.
function isGroup(g: unknown): g is DevGroup {
  const pgid = (g as Partial<DevGroup> | null)?.pgid;
  return typeof pgid === "number" && Number.isInteger(pgid) && pgid > 1;
}

export function readLedger(file: string): DevGroup[] {
  try {
    const { groups } = JSON.parse(fs.readFileSync(file, "utf8")) as { groups?: unknown };
    return Array.isArray(groups) ? groups.filter(isGroup) : [];
  } catch {
    return [];
  }
}

function writeLedger(file: string, groups: DevGroup[]) {
  try {
    if (!groups.length) {
      fs.rmSync(file, { force: true });
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeFileAtomic(file, JSON.stringify({ groups }));
  } catch {
    // A ledger we can't write only costs the reap after a crash; never the server start.
  }
}

export function recordGroup(file: string, group: DevGroup) {
  writeLedger(file, [...readLedger(file).filter((g) => g.pgid !== group.pgid), group]);
}

export function forgetGroup(file: string, pgid: number) {
  const groups = readLedger(file);
  if (groups.some((g) => g.pgid === pgid)) writeLedger(file, groups.filter((g) => g.pgid !== pgid));
}

export interface PsRow {
  pid: number;
  pgid: number;
  // Seconds since the process started.
  elapsed: number;
}

// ps's etime: [[dd-]hh:]mm:ss.
export function parseEtime(etime: string): number {
  const dash = etime.indexOf("-");
  const days = dash < 0 ? 0 : Number(etime.slice(0, dash));
  const [s = 0, m = 0, h = 0] = etime.slice(dash + 1).split(":").map(Number).reverse();
  return days * 86_400 + h * 3_600 + m * 60 + s;
}

export function parsePs(out: string): PsRow[] {
  const rows: PsRow[] = [];
  for (const line of out.split("\n")) {
    const [pid, pgid, etime] = line.trim().split(/\s+/);
    if (!pid || !pgid || !etime) continue;
    rows.push({ pid: Number(pid), pgid: Number(pgid), elapsed: parseEtime(etime) });
  }
  return rows;
}

function listProcesses(): PsRow[] {
  return parsePs(execFileSync("ps", ["-Ao", "pid=,pgid=,etime="], { encoding: "utf8", timeout: 5_000 }));
}

// The ledger's groups still worth ending. A group with members but no leader is ours: the kernel doesn't hand out a pid
// that still names a live process group. A live leader must have started when we spawned ours, or the pid was reused.
export function leftovers(groups: DevGroup[], rows: PsRow[], now: number): DevGroup[] {
  return groups.filter((g) => {
    const members = rows.filter((r) => r.pgid === g.pgid);
    if (!members.length) return false;
    const leader = members.find((r) => r.pid === g.pgid);
    if (!leader) return true;
    return Math.abs(now - leader.elapsed * 1_000 - g.startedAt) <= START_SLACK_MS;
  });
}

const signalProcess = (pid: number, signal: NodeJS.Signals) => {
  process.kill(pid, signal);
};
const afterUnref = (fn: () => void, ms: number) => {
  setTimeout(fn, ms).unref();
};

export interface ReapDeps {
  list?: () => PsRow[];
  kill?: (pid: number, signal: NodeJS.Signals) => void;
  now?: () => number;
  later?: (fn: () => void, ms: number) => void;
}

// Ends the dev servers a previous Weft left running and empties the ledger. Returns the groups it signalled.
export function reapLeftovers(file: string, deps: ReapDeps = {}): DevGroup[] {
  if (process.platform === "win32") return [];
  const all = readLedger(file);
  if (!all.length) return [];
  const { list = listProcesses, kill = signalProcess, now = Date.now, later = afterUnref } = deps;
  let rows: PsRow[];
  try {
    rows = list();
  } catch {
    return [];
  }
  // Another Weft server on this data folder (a second window's server, a local web board) keeps its own.
  const kept = all.filter((g) => g.owner !== undefined && g.owner !== process.pid && rows.some((r) => r.pid === g.owner));
  const found = leftovers(all.filter((g) => !kept.includes(g)), rows, now());
  const signal = (pgid: number, sig: NodeJS.Signals) => {
    try {
      kill(-pgid, sig);
    } catch {
      // Already gone.
    }
  };
  for (const g of found) signal(g.pgid, "SIGTERM");
  if (found.length) later(() => found.forEach((g) => signal(g.pgid, "SIGKILL")), REAP_GRACE_MS);
  writeLedger(file, kept);
  return found;
}
