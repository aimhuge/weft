// A card stopped on a question or a permission holds a restart only ASK_GRACE_MS (lib/ask-grace.ts): a worker with a card
// asking overnight held every message sent to it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardEvent, Card } from "./types";

const cards = new Map<string, Card>();
const busy = new Set<string>();
const queued = new Map<string, string[]>();
const events: BoardEvent[] = [];
const listeners = new Set<(event: BoardEvent) => void>();
const shell = vi.fn<(route: string, body?: Record<string, unknown>) => Promise<unknown>>(() => Promise.resolve({ ok: true }));

vi.mock("./store", () => ({
  getCard: (id: string) => cards.get(id),
  updateCard: (id: string, patch: Partial<Card>) => Object.assign(cards.get(id)!, patch),
}));
vi.mock("./runner-state", () => ({ busyCards: () => [...busy], queued }));
vi.mock("./browser-tools", () => ({ shell: (route: string, body?: Record<string, unknown>) => shell(route, body) }));
vi.mock("./bus", () => ({
  publish: (event: BoardEvent) => events.push(event),
  subscribe: (listener: (event: BoardEvent) => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
}));

const { armRestart, ASK_GRACE_MS, cancelRestart, restartStatus, SETTLE_MS } = await import("./restart-when-idle");

const card = (id: string, over: Partial<Card> = {}) =>
  cards.set(id, { id, title: `Card ${id}`, prompt: "", cwd: "/tmp", backend: "claude", permissionMode: "default", column: "review", createdAt: 0, updatedAt: 0, ...over });
// A card changed on the board: what the drain listens for.
const cardEvent = (id: string) => listeners.forEach((l) => l({ type: "card", card: cards.get(id)! }));
const lastRestart = () => events.flatMap((e) => (e.type === "restart" ? [e.restart] : [])).at(-1);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("WEFT_SHELL_URL", "http://127.0.0.1:9");
  cards.clear();
  busy.clear();
  queued.clear();
  events.length = 0;
  shell.mockClear();
});

afterEach(() => {
  cancelRestart();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("a card only asking you", () => {
  const ask = { id: "q", index: 0, toolName: "AskUserQuestion", title: "Which one?", input: {} } as unknown as Card["pending"];

  it("holds the restart for ASK_GRACE_MS, then lets it go so its turn resumes and asks again", async () => {
    card("a", { pending: ask });
    busy.add("a");
    expect(armRestart().waiting).toEqual([{ id: "a", title: "Card a" }]);
    await vi.advanceTimersByTimeAsync(ASK_GRACE_MS - 1);
    expect(shell).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(lastRestart()?.waiting).toEqual([]);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(shell).toHaveBeenCalledWith("/app/restart", { then: "relaunch" });
  });

  it("still waits past the grace for a card running a turn, or one asking with queued messages", async () => {
    card("a", { pending: ask });
    card("b");
    busy.add("a");
    busy.add("b");
    armRestart();
    await vi.advanceTimersByTimeAsync(ASK_GRACE_MS + SETTLE_MS);
    expect(shell).not.toHaveBeenCalled();
    expect(restartStatus().waiting).toEqual([{ id: "b", title: "Card b" }]);

    busy.delete("b");
    queued.set("a", ["more"]);
    cardEvent("b");
    await vi.advanceTimersByTimeAsync(SETTLE_MS * 2);
    expect(shell).not.toHaveBeenCalled();
    expect(restartStatus().waiting).toEqual([{ id: "a", title: "Card a" }]);
  });

  it("a cancelled drain's grace timer does nothing", async () => {
    card("a", { pending: ask });
    busy.add("a");
    armRestart();
    cancelRestart();
    await vi.advanceTimersByTimeAsync(ASK_GRACE_MS + SETTLE_MS);
    expect(shell).not.toHaveBeenCalled();
  });
});
