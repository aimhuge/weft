// Ask mode: a card for a quick question (the Ask switch in the ⌘N New thread dialog). It is a real card on the warm
// spare, so its reply starts as fast as any; what differs is what its turns are told and where they end:
// - Each turn's <weft-env> block carries ASK_LINE (lib/turn-env.ts), because a spare's system prompt was fixed before
//   anyone knew what the card would be. The line lifts the build rules: no stage, no plan page, no review tour.
// - A turn that answers settles the card in Done (askColumn), never Review, so a move to Done's wrap-up (/weft:done's
//   commit and push) never runs. A turn that waits on you stays in Needs you; a stopped or failed one goes to Review.
// - It carries the `ask` tag, so it's easy to find among Done cards. "Make it a build thread" drops the flag and the tag.
import { normalizeTags } from "./tags";
import type { Card, Column } from "./types";

export const ASK_TAG = "ask";

// The <weft-env> line for an Ask card's turn: no "<" in it, so the block's own pattern (lib/env-block.ts) still matches.
export const ASK_LINE =
  "mode: Ask. This card is a quick question, not a build: your reply is the answer. Answer it directly and briefly; skip the stage, the plan page, the living page and the review tour; open something in the pane only when it helps the answer (a doc, a diagram). End with BOARD STATUS column=done (needs_you only if you must ask something back), stage=Done. Weft files the card in Done; if the user asks for real work, say they can make it a build thread from the card menu.";

export function isAsk(card: Pick<Card, "ask"> | undefined): boolean {
  return card?.ask === true;
}

// The flag and the tag a new card gets from a request body's `ask`, merged into the tags it already has.
export function askFromBody(body: Record<string, unknown>, tags: string[] | undefined): Pick<Card, "ask" | "tags" | "tagsBy"> {
  if (body.ask !== true) return {};
  return { ask: true, tags: normalizeTags([...(tags ?? []), ASK_TAG]), tagsBy: "user" };
}

// Where an Ask card's turn settles, given the column an ordinary card's would (lib/turn.ts columnAfterTurn): an answer
// goes to Done whatever the status line said; Needs you (it asked something back) and Review (stopped, failed) stay.
export function askColumn(card: Pick<Card, "ask"> | undefined, column: Column, failed: boolean): Column {
  if (!isAsk(card) || failed || column === "needs_you") return column;
  return column === "running" ? column : "done";
}

// The patch that turns an Ask card into an ordinary build thread: the flag and its tag go.
export function buildThreadPatch(card: Pick<Card, "tags">): Pick<Card, "ask" | "tags"> {
  return { ask: undefined, tags: (card.tags ?? []).filter((t) => t !== ASK_TAG) };
}
