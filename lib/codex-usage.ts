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

/** Record the shared Codex bucket. Additional model buckets don't represent the account's plan. */
export async function pollCodexUsage(now = Date.now()): Promise<void> {
  try {
    const bin = executableFor("codex");
    if (!bin) return;
    const env = cliEnv();
    delete env.CLAUDE_CODE_ENTRYPOINT;
    const snapshot = codexSnapshot(await readUsage(bin, env));
    if (!snapshot) return;
    const fiveHour = snapshot.primary?.windowDurationMins === FIVE_HOURS_MINS ? readingOf(snapshot.primary) : undefined;
    const sevenDay = snapshot.secondary?.windowDurationMins === SEVEN_DAYS_MINS ? readingOf(snapshot.secondary) : undefined;
    const limits: { fiveHour?: LimitWindow; sevenDay?: LimitWindow } = {};
    if (fiveHour) limits.fiveHour = fiveHour;
    if (sevenDay) limits.sevenDay = sevenDay;
    if (limits.fiveHour || limits.sevenDay) recordLimits("codex", limits, now);
  } catch {
    // Signed out, an older CLI, or the usage endpoint is unavailable. Keep the last good reading.
  }
}
