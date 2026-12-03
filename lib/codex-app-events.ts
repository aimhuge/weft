import { fileReply, fileResult, fileToolResult, fileToolStart, noteTouched, type CliUsage } from "./cli-messages";
import { publish } from "./bus";
import { CODEX_DEFAULT_MODEL } from "./new-thread";
import { usesSecrets } from "./secret-run";
import type { Session } from "./runner-state";

// The subset of Codex app-server v2 notifications that belongs in a card's transcript.
// All notifications, including those from Codex subagents, arrive on the same connection.
type Item = {
  id: string;
  type: string;
  text?: string;
  command?: string;
  aggregatedOutput?: string | null;
  exitCode?: number | null;
  changes?: { path: string }[];
  status?: string;
  server?: string;
  tool?: string;
  arguments?: Record<string, unknown>;
  result?: { content: ({ type?: string; text?: string } | null)[]; isError?: boolean } | null;
  error?: { message: string } | null;
};
type Tokens = { inputTokens: number; outputTokens: number; cachedInputTokens: number; cacheWriteInputTokens?: number };
type Turn = { id: string; status: string; error?: { message: string } | null };
type Params = {
  threadId?: string;
  turnId?: string;
  turn?: Turn;
  delta?: string;
  item?: Item;
  tokenUsage?: { total: Tokens };
};

function toolUse(item: Item) {
  if (item.type === "mcpToolCall") return { name: `mcp__${item.server}__${item.tool}`, input: item.arguments ?? {} };
  return { name: "Bash", input: { command: item.command ?? "Codex command" } };
}

function toolOutcome(item: Item) {
  if (item.type === "mcpToolCall") {
    const result = item.result?.content.filter((block) => block?.type === "text").map((block) => block?.text).join("\n").trim() ?? "";
    return { result: item.error?.message ?? result, isError: !!item.error || item.status === "failed" || item.result?.isError === true };
  }
  const exit = item.exitCode;
  return {
    result: item.aggregatedOutput?.trim() || (exit == null ? "" : `Exited with code ${exit}.`),
    isError: item.status === "failed" || item.status === "declined" || (exit != null && exit !== 0),
  };
}

async function fileTool(session: Session, item: Item, model: string, complete: boolean) {
  await fileToolStart(session, item.id, toolUse(item), model, "codex");
  if (!complete) return;
  const outcome = toolOutcome(item);
  if (item.server === "browser" && !outcome.isError &&
      (item.tool === "open_url" || (item.tool === "focus" && outcome.result.startsWith("Reloaded; ")))) {
    session.openedPane = true;
  }
  await fileToolResult(session, item.id, outcome);
}

type Transcript = { completed: Set<string>; reply?: string; usage?: CliUsage };

async function fileItem(session: Session, model: string, state: Transcript, item: Item | undefined, complete: boolean) {
  if (!item?.id || state.completed.has(item.id)) return;
  if (complete) state.completed.add(item.id);
  if (item.type === "commandExecution" || item.type === "mcpToolCall") {
    await fileTool(session, item, model, complete);
  } else if (complete && item.type === "fileChange") {
    noteTouched(session, (item.changes ?? []).map((change) => change.path));
  } else if (complete && item.type === "agentMessage" && item.text?.trim()) {
    state.reply = item.text;
    await fileReply(session, item.text, model, "codex");
  }
}

async function finishTurn(session: Session, model: string, state: Transcript, turn: Turn) {
  if (turn.status === "interrupted") session.stopping = true;
  await fileResult(session, model, {
    text: session.stopping ? "Stopped" : state.reply,
    error: turn.status === "failed" ? turn.error?.message ?? "Codex turn failed." : undefined,
    usage: state.usage,
  });
}

function forwardDelta(cardId: string, delta: string | undefined) {
  // A split vault value can't be scrubbed until the whole reply is available.
  if (delta && !usesSecrets(cardId)) publish({ type: "delta", cardId, text: delta });
}

/** Create one receiver for one acknowledged turn. The caller delivers its notifications in wire order. */
export function codexAppEvents(session: Session, threadId: string, turnId: string) {
  const state: Transcript = { completed: new Set() };
  let finished = false;
  const selected = session.spec.model;
  const model = selected && selected !== CODEX_DEFAULT_MODEL ? selected : "Codex";

  return async (method: string, params: Params): Promise<boolean> => {
    if (finished || params.threadId !== threadId) return false;
    if (method === "turn/completed") {
      if (params.turn?.id !== turnId) return false;
      finished = true;
      await finishTurn(session, model, state, params.turn);
      return true;
    }
    if (params.turnId !== turnId || !session.cardId) return false;
    if (method === "thread/tokenUsage/updated") {
      // The status strip replaces its thread-wide counter with this snapshot after each turn.
      const total = params.tokenUsage?.total;
      if (total) state.usage = { input: total.inputTokens, output: total.outputTokens, cacheRead: total.cachedInputTokens, cacheWrite: total.cacheWriteInputTokens };
    } else if (method === "item/agentMessage/delta") {
      forwardDelta(session.cardId, params.delta);
    } else if (method === "item/completed" || method === "item/started") {
      await fileItem(session, model, state, params.item, method === "item/completed");
    }
    return false;
  };
}

export const CODEX_APP_EVENT_CODE = [codexAppEvents, toolUse, toolOutcome, fileTool, fileItem, finishTurn, forwardDelta];
