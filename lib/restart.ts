import { sessions } from "./runner-state";
import { retry, isBusy, sendMessage } from "./runner";
import { getThread } from "./store";

// Restart replays the last message. A live Codex connection can run it in the same conversation.
export async function restartTurn(cardId: string) {
  const session = sessions.get(cardId);
  if (session?.interrupting) await session.interrupting;
  if (isBusy(cardId)) throw new Error("This thread is already running.");
  const last = getThread(cardId).findLast((item) => item.kind === "user");
  if (!last) throw new Error("This thread has no message to run again.");
  if (session?.spec.backend === "codex" && sessions.get(cardId) === session) {
    sendMessage(cardId, last.text, { echo: false });
    return;
  }
  await retry(cardId);
}
