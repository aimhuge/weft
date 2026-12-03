import { hookCommand } from "./answer";
import type { GuardEvent } from "./decide";
import { GUARD_TOKEN_ENV, GUARD_URL_ENV } from "./turn";

// The app-server loads these command-line hooks for the card. The runner checks
// their hashes and grants trust for the thread (lib/codex-app-config.ts).
const EVENTS: GuardEvent[] = ["PreToolUse", "PostToolUse"];

// An ask can wait on you (lib/guards/ask.ts), so the hook may take as long as curl allows it.
const HOOK_TIMEOUT = 3600;

// TOML's basic strings take JSON's escapes, so JSON.stringify writes them.
function hookConfig(event: GuardEvent): string {
  return `hooks.${event}=[{matcher="*",hooks=[{type="command",command=${JSON.stringify(hookCommand("codex", event))},timeout=${HOOK_TIMEOUT}}]}]`;
}

/** The app-server args that put the turn's tool calls through Weft's guards. */
export function codexGuardArgs(): string[] {
  const hidden = JSON.stringify([GUARD_TOKEN_ENV, GUARD_URL_ENV, "WEFT_MCP_TOKEN"]);
  return [
    "--enable", "hooks",
    ...EVENTS.flatMap((event) => ["--config", hookConfig(event)]),
    "--config", `shell_environment_policy.exclude=${hidden}`,
  ];
}
