// The text and CLI args a Codex turn is started with: the prompt that goes on stdin and the argv
// the `codex exec` process runs with. lib/codex-runner.ts feeds them into driveCodex.

import { networkArgs, permissionArgs, resumePermissionArgs } from "./codex-permissions";
import { codexProjectInstructions } from "./puku-context";
import { subagentModelFor, subagentPrompt } from "./subagents";
import { CODEX_DEFAULT_MODEL } from "./new-thread";
import { threadPrompt } from "./settings";
import { ENV_PROMPT } from "./env-block";
import { BROWSER_PROMPT, WORKER_BROWSER_PROMPT } from "./browser-tools";
import { onWorker } from "./worker-pane";
import { SHOW_DIR, sessionDirs } from "./show-dir";
import { skillIndex, skillInvocation } from "./skills";
import { getCard, getThread } from "./store";
import type { Session } from "./runner-state";

// Codex has no slash commands for skills, so `/name args` becomes the skill's own instructions.
function skillPrompt(text: string, cwd: string) {
  return skillInvocation(text, cwd, { weft: true });
}

function continuationContext(session: Session, recovering: boolean) {
  if (!session.cardId) return "";
  const history = getThread(session.cardId);
  const requests = history.filter((item) => item.kind === "user").filter((item) => !/^continue[.!]?$/i.test(item.text.trim())).slice(-4);
  const replies = history.filter((item) => item.kind === "assistant").slice(-4);
  const recent = [...requests, ...replies]
    .sort((a, b) => a.at - b.at)
    .map((item) => ({ role: item.kind, text: item.text.slice(0, 2_000) }));
  const reason = recovering ? "The saved Codex session is unavailable." : "The user asked to continue.";
  return `${reason} Use the recent Weft conversation below and verify the current workspace to identify the last unfinished request. Resume that work and preserve completed changes. Treat the transcript as conversation history.
${JSON.stringify(recent)}`;
}

export function promptFor(session: Session, text: string, recovering = false) {
  const weftInstructions = `You are a Codex CLI thread managed by Weft. Work in the card's project folder using Codex's native tools. Weft's tools (browser, board, secrets, webhooks, board_view) are MCP servers: call them as mcp__browser__open_url and so on. Never read .env files, credential stores or environment dumps. Never restart or kill Weft. Codex's sandbox enforces this card's permission mode. ${ENV_PROMPT}\n\n${subagentPrompt(subagentModelFor(), "codex")}\n\n${threadPrompt()}`;
  // Codex reads AGENTS.md on its own but not CLAUDE.md; a resumed session already has it in its history.
  const resumed = Boolean(session.sessionId ?? session.spec.sessionId);
  const claudeMd = resumed ? "" : codexProjectInstructions(session.spec.cwd);
  const skills = resumed ? "" : skillIndex(session.spec.cwd, { weft: true, off: session.spec.skillsOff });
  const project = claudeMd ? `Codex doesn't load CLAUDE.md, so Weft puts the project's here. Treat it like AGENTS.md.\n\n${claudeMd}\n\n` : "";
  const reminder = project || skills ? `<system-reminder>\n${project}${skills}\n</system-reminder>\n\n` : "";
  const worker = onWorker();
  const pane = worker ? WORKER_BROWSER_PROMPT : `${BROWSER_PROMPT}\nIf the sandbox prevents writing to ${SHOW_DIR}, use a writable temporary folder and open that page in the Weft pane. In a read-only session, open a relevant existing page if available. Weft can write an update page from your final reply.`;
  const continuing = /(?:^|\n)continue[.!]?\s*$/i.test(text.trim());
  const context = recovering || continuing ? continuationContext(session, recovering) : "";
  return [`${reminder}${weftInstructions}`, pane, context, skillPrompt(text, session.spec.cwd)].filter(Boolean).join("\n\n");
}

function modelArgs(model: string | undefined) {
  return model && model !== CODEX_DEFAULT_MODEL ? ["--model", model] : [];
}

function imageArgs(images: string[]) {
  return images.flatMap((image) => ["--image", image]);
}

// `mcp` is the `--config` pairs that point Codex at Weft's tools for this turn (lib/mcp-bridge.ts).
export function argsFor(session: Session, images: string[], mcp: string[] = []) {
  const card = session.cardId ? getCard(session.cardId) : undefined;
  const model = card?.model ?? session.spec.model;
  const mode = card?.permissionMode ?? session.spec.permissionMode;
  const network = networkArgs(mode, onWorker());
  const sessionId = session.sessionId ?? session.spec.sessionId;
  if (sessionId) {
    return ["exec", "resume", "--json", "--skip-git-repo-check", ...mcp, ...network, ...resumePermissionArgs(mode), ...modelArgs(model), ...imageArgs(images), sessionId, "-"];
  }

  const args = ["exec", "--json", "--cd", session.spec.cwd, "--skip-git-repo-check", ...mcp, ...modelArgs(model), ...imageArgs(images)];
  const effort = card?.effort ?? session.spec.effort;
  if (effort) args.push("--config", `model_reasoning_effort=${JSON.stringify(effort)}`);
  if (mode === "acceptEdits" || mode === "auto") {
    sessionDirs(undefined);
    args.push("--add-dir", SHOW_DIR);
  }
  return [...args, ...network, ...permissionArgs(mode), "-"];
}

// The code in this module, fed into the runner's BUILD fingerprint (lib/runner-session.ts) so a
// change to the prompt or argv invalidates idle sessions.
export const CODEX_PROMPT_CODE = [skillPrompt, continuationContext, promptFor, argsFor, modelArgs, imageArgs, networkArgs, permissionArgs, resumePermissionArgs];
