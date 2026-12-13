// GET /api/cards?brief=1: Electron main's tray and keep-working get each card's id, title and column, not the full board.
import { describe, expect, it, vi } from "vitest";

const cards = [
  { id: "a", title: "A", column: "needs_you", prompt: "a long prompt", tasks: [{ id: "t" }] },
  { id: "b", title: "B", column: "running", archived: true, touchedFiles: ["/x"] },
];
vi.mock("@/lib/host-api", () => ({ runVerb: () => Promise.resolve({ cards, roots: { "/w": "/r" } }), hostFail: vi.fn(), needsElevation: vi.fn() }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/guard", () => ({ guard: () => null, elevated: () => null }));
vi.mock("@/lib/copilot", () => ({ prewarm: vi.fn() }));
vi.mock("@/lib/host-facts", () => ({ warmHostFacts: async () => {} }));
vi.mock("@/lib/activation", () => ({ trackActivation: async () => {} }));

const { GET } = await import("./cards/route");

describe("GET /cards?brief=1", () => {
  it("answers each card's id, title, column and archived flag only", async () => {
    const res = await GET(new Request("http://localhost/api/cards?brief=1"));
    expect(await res.json()).toEqual({
      cards: [
        { id: "a", title: "A", column: "needs_you" },
        { id: "b", title: "B", column: "running", archived: true },
      ],
    });
  });

  it("still answers the full list, home and roots without it", async () => {
    const json = (await (await GET(new Request("http://localhost/api/cards"))).json()) as { cards: { prompt?: string }[]; roots: object; home: unknown };
    expect(json.cards[0]?.prompt).toBe("a long prompt");
    expect(json.roots).toEqual({ "/w": "/r" });
    expect(typeof json.home).toBe("string");
  });
});
