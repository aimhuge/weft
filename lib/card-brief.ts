import type { Card } from "./types";

// A card as Electron main reads it from GET /api/cards?brief=1: the tray lists the cards that need you (id, title),
// keep-working counts the ones Running. Everything else (prompts, tasks, touched files) stays on the server.
export type CardBrief = Pick<Card, "id" | "title" | "column" | "archived">;

export function cardBrief(card: Card): CardBrief {
  return { id: card.id, title: card.title, column: card.column, ...(card.archived && { archived: card.archived }) };
}
