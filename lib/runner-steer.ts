// Delivery of plain messages into a running turn. SDK threads take an inbox message, and Codex
// takes a turn/steer request addressed to the current turn.
import { randomUUID } from "node:crypto";
import { errorText, hooks, type Session } from "./runner-state";
import { holdMessage } from "./scheduled-hold";
import { appendThread, getCard } from "./store";
import { turnEnv } from "./turn-env";

export function canSteer(session: Session | undefined): session is Session {
  if (!session?.busy || session.stopping || session.spec.copilot) return false;
  return session.spec.backend === "claude" || session.spec.backend === "puku" || Boolean(session.codexTurn);
}

// The thread shows it where you sent it, marked mid-turn. It has no prompt id: the CLI folds it into the turn
// that's running rather than starting one, so ↑ has no turn of its own to rewind and sends an edit as a copy.
// cli is what the CLI gets: the text, with what your "!" commands printed since your last message (lib/shell.ts).
export function steer(cardId: string, session: Session, text: string, cli = text) {
  // Mid-turn messages carry their own timestamp and shell context.
  const input = `${turnEnv(cardId, cli)}${cli}`;
  if (session.codexTurn) {
    const delivered = session.codexTurn.steer(input);
    void delivered.then(
      () => { if (getCard(cardId)) appendThread(cardId, { kind: "user", text, at: Date.now(), midTurn: true }); },
      (error: unknown) => rejectedSteer(cardId, text, error),
    );
    return;
  }
  const uuid = randomUUID();
  session.inbox.push(input, uuid);
  (session.steered ??= new Set()).add(uuid);
  appendThread(cardId, { kind: "user", text, at: Date.now(), midTurn: true });
}

// A completed turn can reject a steer before its terminal notification reaches Weft. An explicit
// rejection is safe to queue. A broken connection has unknown delivery, so keep the text and report it.
function rejectedSteer(cardId: string, text: string, error: unknown) {
  const card = getCard(cardId);
  if (!card) return;
  const reason = errorText(error);
  // Each Next route can load its own RPC client class, while sessions are shared across routes.
  const rejected = error instanceof Error && "code" in error && error.code === -32600;
  if (rejected && /^(no active turn to steer$|expected active turn id )/.test(reason)) {
    holdMessage(card, text, { reason: "afterTurn" });
    hooks.sendHeld(cardId);
    return;
  }
  appendThread(cardId, { kind: "user", text, at: Date.now() });
  appendThread(cardId, { kind: "result", text: `Codex did not confirm the mid-turn message: ${reason}`, isError: true, at: Date.now() });
}

// At a turn's result: whether a message sent mid-turn is still waiting in the CLI, because the turn ended without
// another tool call to fold it in after. The CLI then runs it as a turn of its own, straight after this result.
// The result lists the messages the turn took in (user_message_uuids); puku's doesn't, so its follow-on turn is
// picked up as its first reply arrives instead (lib/runner-turn.ts handleAssistant).
export function waitingInCli(session: Session, took: string[] | undefined): boolean {
  const steered = session.steered;
  if (!steered?.size) return false;
  if (!took) {
    steered.clear();
    return false;
  }
  for (const id of took) steered.delete(id);
  return steered.size > 0;
}
