// @vitest-environment node
// An Ask card through the runner (lib/ask-mode.ts): its turns carry the Ask line, show no starter page, and an answer
// files it in Done whatever its status line said. Same harness as lib/runner.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flush, makeCard, nth, resetHarness, success } from "./runner.harness";
import type { Card } from "./types";

const h = await vi.hoisted(async () => (await import("./runner.harness")).harnessState());

vi.mock("@anthropic-ai/claude-agent-sdk", async () => (await import("./runner.harness")).sdkMock(h));
vi.mock("./store", async () => (await import("./runner.harness")).storeMock(h));
vi.mock("./bus", async () => (await import("./runner.harness")).busMock(h));
vi.mock("./env", async () => (await import("./runner.harness")).envMock());
vi.mock("./import", async () => (await import("./runner.harness")).importMock(h));
vi.mock("./settings", async () => (await import("./runner.harness")).settingsMock(h));
vi.mock("./login", async () => (await import("./runner.harness")).loginMock(h));
vi.mock("node:child_process", async (importOriginal) =>
  (await import("./runner.harness")).childProcessMock(h, await importOriginal<typeof import("node:child_process")>()),
);
vi.mock("./show", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./show")>()),
  showStarter: vi.fn(() => Promise.resolve()),
  showAfterTurn: vi.fn(() => Promise.resolve()),
}));

// The mocked pane pages, loaded once here: a cold import inside a test can outrun its timeout when the suite is busy.
const { showStarter } = await import("./show");
let runner: typeof import("./runner");
let cwd: string;
const addCard = (over: Partial<Card> = {}) => makeCard(h, cwd, over);
const card = (id: string) => h.cards.get(id)!;
const lastQuery = () => nth(h.queries, -1, "query");

async function answer(id: string, reply: string) {
  runner.sendMessage(id, "what is a weft?");
  await flush();
  lastQuery().emit(success(reply));
  await flush();
}

beforeEach(async () => {
  cwd = resetHarness(h);
  vi.resetModules();
  runner = await import("./runner");
});

afterEach(async () => {
  for (const q of h.queries) q.options.abortController.abort();
  await flush(2);
});

describe("an Ask card's turn", () => {
  it("carries the Ask line and shows no starter page", async () => {
    addCard({ id: "q", ask: true });
    runner.sendMessage("q", "what is a weft?");
    await flush();
    expect(lastQuery().raw[0]).toContain("mode: Ask.");
    expect(lastQuery().received[0]).toBe("what is a weft?");
    expect(showStarter).not.toHaveBeenCalled();
  });

  it("files the answer in Done even when the status line says Review", async () => {
    addCard({ id: "q", ask: true });
    await answer("q", "The thread across the loom.\nBOARD STATUS: column=review | stage=Done | remaining=none");
    expect(card("q").column).toBe("done");
  });

  it("stays in Needs you when it asked something back", async () => {
    addCard({ id: "q", ask: true });
    await answer("q", "Which repo?\nBOARD STATUS: column=needs_you | stage=Done | remaining=your answer");
    expect(card("q").column).toBe("needs_you");
  });

  it("leaves an ordinary card where its status line says", async () => {
    addCard({ id: "b" });
    await answer("b", "Built.\nBOARD STATUS: column=review | stage=First shot | remaining=none");
    expect(card("b").column).toBe("review");
    expect(lastQuery().raw[0]).not.toContain("mode: Ask.");
  });
});
