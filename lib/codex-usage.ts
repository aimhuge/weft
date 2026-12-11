import os from "node:os";
import { AcpClient } from "./acp-client";
import { executableFor } from "./cli-path";
import { spawnCli } from "./cli-process";
import { cliEnv } from "./env";
import { recordLimits } from "./limit-history";
import type { LimitWindow } from "./types";

type Window = { usedPercent?: number; windowDurationMins?: number | null; resetsAt?: number | null };
type Snapshot = { limitId?: string | null; primary?: Window | null; secondary?: Window | null };
type Usage = { rateLimits?: Snapshot; rateLimitsByLimitId?: Record<string, Snapshot> | null };

const USAGE_TIMEOUT_MS = 15_000;
const FIVE_HOURS_MINS = 300;
const SEVEN_DAYS_MINS = 10_080;

// How long a window runs, in minutes, and which of the strip's two windows it is. Codex reports a
// plan's windows by their length, not their slot: a plan with only a weekly window puts it in
// `primary` and leaves `secondary` null, and a plan with both puts the 5-hour one in `primary`.
// Keying off the slot instead of the length missed every plan that isn't shaped exactly like that,
// so a weekly-only plan recorded nothing at all and the strip had no Codex line to show.
const WINDOW_BY_MINS: Record<number, "fiveHour" | "sevenDay"> = {
  [FIVE_HOURS_MINS]: "fiveHour",
  [SEVEN_DAYS_MINS]: "sevenDay",
};

async function readUsage(bin: string, env: NodeJS.ProcessEnv): Promise<Usage | undefined> {
  const abort = new AbortController();
  const proc = spawnCli({ command: bin, args: ["app-server", "--listen", "stdio://"], cwd: os.tmpdir(), env, signal: abort.signal });
  const client = new AcpClient(
    (line) => proc.stdin.write(line),
    () => Promise.reject(new Error("The Codex usage poll only reads account limits.")),
    () => {},
  );
  const close = () => client.close();
  proc.on("error", close);
  proc.stdin.on("error", close);
  void client.listen(proc.stdout).catch(close);
  const timer = setTimeout(close, USAGE_TIMEOUT_MS);
  try {
    await client.request("initialize", { clientInfo: { name: "weft", title: "Weft", version: process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0" } });
    client.notify("initialized", null);
    return await client.request<Usage | undefined>("account/rateLimits/read", { excludeResetCreditDetails: true });
  } finally {
    clearTimeout(timer);
    client.close();
    proc.stdin.end();
    abort.abort();
  }
}

/** One window's reading: the share used, and the reset time when the CLI gave a usable one. */
function readingOf(window: Window | null | undefined): LimitWindow | undefined {
  const used = window?.usedPercent;
  if (typeof used !== "number" || !Number.isFinite(used) || used < 0) return undefined;
  const reset = window?.resetsAt;
  const resetsAt = typeof reset === "number" && Number.isFinite(reset) && reset > 0 ? reset : undefined;
  return { used, ...(resetsAt ? { resetsAt } : {}) };
}

/** The account's own bucket. Other buckets are per-model, which isn't the plan. */
function codexSnapshot(usage: Usage | undefined): Snapshot | undefined {
  const snapshot = usage?.rateLimitsByLimitId?.codex ?? usage?.rateLimits;
  if (snapshot?.limitId && snapshot.limitId !== "codex") return undefined;
  return snapshot;
}

/**
 * The strip's two windows from a Codex snapshot, each read from whichever slot holds it.
 *
 * A window is identified by how long it runs (300 minutes for the 5-hour one, 10080 for the
 * weekly one), not by whether it arrived first: a plan with only a weekly window reports it as
 * `primary` and leaves `secondary` null, and a plan with both reports the 5-hour one as
 * `primary`. Reading by slot therefore dropped the weekly window of every plan that has no
 * 5-hour window, which recorded nothing at all — and a plan with no reading looks exactly like a
 * plan Weft knows nothing about.
 */
export function codexLimits(snapshot: Snapshot | undefined): { fiveHour?: LimitWindow; sevenDay?: LimitWindow } {
  const limits: { fiveHour?: LimitWindow; sevenDay?: LimitWindow } = {};
  for (const window of [snapshot?.primary, snapshot?.secondary]) {
    const mins = window?.windowDurationMins;
    const kind: "fiveHour" | "sevenDay" | undefined = typeof mins === "number" ? WINDOW_BY_MINS[mins] : undefined;
    if (!kind || limits[kind]) continue;
    const reading = readingOf(window);
    if (reading) limits[kind] = reading;
  }
  return limits;
}

/** Record the shared Codex bucket. Additional model buckets don't represent the account's plan. */
export async function pollCodexUsage(now = Date.now()): Promise<void> {
  try {
    const bin = executableFor("codex");
    if (!bin) return;
    const env = cliEnv();
    delete env.CLAUDE_CODE_ENTRYPOINT;
    const limits = codexLimits(codexSnapshot(await readUsage(bin, env)));
    if (limits.fiveHour || limits.sevenDay) recordLimits("codex", limits, now);
  } catch {
    // Signed out, an older CLI, or the usage endpoint is unavailable. Keep the last good reading.
  }
}
