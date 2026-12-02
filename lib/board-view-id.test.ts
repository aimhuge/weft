import { describe, expect, it } from "vitest";
import { groupByColumn, topMatches } from "./board-view";
import type { Card } from "./types";

// The filter box finds a card by its id: the full uuid, or the short id the thread shows (7f6b6420).
function card(id: string, title = "Untitled"): Card {
  return { id, title, prompt: "do the thing", cwd: "/repo", backend: "claude", permissionMode: "default", column: "backlog", createdAt: 1, updatedAt: 1 };
}

const view = (query: string) => ({ project: null, query, sort: "newest" as const, showArchived: false });
const ids = (query: string, cards: Card[]) => groupByColumn(cards, view(query), (c) => c).get("backlog")?.map((c) => c.id);

const target = card("7f6b6420-1c2d-4e5f-9a0b-123456789abc", "Rebuild rings");
const other = card("a1b2c3d4-0000-4000-8000-000000000000", "Fix login");

describe("filtering by card id", () => {
  it("finds a card by its short id", () => {
    expect(ids("7f6b6420", [target, other])).toEqual([target.id]);
  });

  it("finds it by the full id, any case, trimmed", () => {
    expect(ids(`  ${target.id.toUpperCase()} `, [target, other])).toEqual([target.id]);
  });

  it("needs at least 4 characters, so a short word doesn't hit every hex id", () => {
    expect(ids("7f6", [target, other])).toEqual([]);
  });

  it("matches the start of the id only", () => {
    expect(ids("6420", [target, other])).toEqual([]);
  });

  it("puts the card in the quick-open list", () => {
    const groups = groupByColumn([target, other], view("7f6b"), (c) => c);
    expect(topMatches(groups, 5, "7f6b").map((m) => m.card.id)).toEqual([target.id]);
  });
});
