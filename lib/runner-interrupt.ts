import { close, type Session } from "./runner-state";

// The acknowledgement of an interrupt can precede turn/completed. An app-server turn resolves
// interrupt() after both, so an immediate Restart can reuse the connection without overlapping turns.
export async function interruptCodex(session: Session, graceMs: number) {
  const turn = session.codexTurn;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (turn) {
      const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, graceMs); });
      await Promise.race([turn.interrupt(), timeout]).catch(() => {});
      if (!session.busy || !session.stopping) return;
    }
    // Stop before turn/start replies, or an unresponsive CLI. Closing the inbox also releases the drive loop.
    close(session);
    await session.done;
  } finally {
    clearTimeout(timer);
    session.interrupting = undefined;
  }
}
