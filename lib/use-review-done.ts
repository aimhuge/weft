"use client";

// The review tour's held messages and its Done (components/ReviewPanelTour.tsx). The tour stands in for the reply box,
// so it shows the card's held and scheduled messages as that box would: a message held for a restart (a worker draining
// to update) must never vanish without a word. And Done sends one /weft:done: not while one is on its way, and not
// while one already waits on the card.
import { useState, type RefObject } from "react";
import type { ComposerHandle } from "./composer-handle";
import type { ScheduledMessage } from "./types";
import { canSendNow } from "./schedule";
import { useThreadTransport } from "./thread-transport";
import { useReplySchedule } from "./use-reply-schedule";

export const DONE = "/weft:done";

export function useReviewDone({
  cardId,
  composer,
  scheduled,
  onSend,
  saveDraft,
  fail,
}: {
  cardId: string;
  composer: RefObject<ComposerHandle | null>;
  scheduled?: ScheduledMessage[];
  onSend: (text: string) => Promise<void>;
  // A held message taken back goes in the step's box, saved as that step's draft.
  saveDraft: (markdown: string) => void;
  fail: (err: unknown) => void;
}) {
  const [finishing, setFinishing] = useState(false);
  // A turn can still be running after the card moves to Review. Its after-turn row records that hold.
  const live = scheduled?.some(canSendNow) ?? false;
  const transport = useThreadTransport();
  const held = useReplySchedule(cardId, composer, saveDraft, fail, scheduled, { live, onStop: () => transport.stop(cardId), onSend, onSent: () => {} });
  const doneWaits = finishing || held.scheduled.some((m) => m.text.trim() === DONE);

  async function finish() {
    if (doneWaits) return;
    setFinishing(true);
    try {
      await onSend(DONE);
    } catch (err) {
      fail(err);
    } finally {
      setFinishing(false);
    }
  }

  return { held, live, doneWaits, finish };
}
