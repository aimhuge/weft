// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { codexAppEvents } from "./codex-app-events";
import { handle } from "./runner-turn";
import { getCard, getThread, replaceThreadItem, updateCard } from "./store";
import { publish } from "./bus";
import { usesSecrets } from "./secret-run";
import type { Session } from "./runner-state";
import type { Card } from "./types";

vi.mock("./runner-turn", () => ({ handle: vi.fn() }));
vi.mock("./store", () => ({ getCard: vi.fn(), updateCard: vi.fn(), getThread: vi.fn(), replaceThreadItem: vi.fn() }));
vi.mock("./secret-run", () => ({ usesSecrets: vi.fn(), redactStored: (_: string, text: string) => Promise.resolve(text) }));
vi.mock("./bus", () => ({ publish: vi.fn() }));

function setup(model?: string) {
  const session = { cardId: "card", sessionId: "thread", toolIndex: new Map(), spec: { cwd: "/project", model } } as unknown as Session;
  const receive = codexAppEvents(session, "thread", "turn");
  const send = (method: string, data: Record<string, unknown>) => receive(method, { threadId: "thread", turnId: "turn", ...data });
  const finish = (status = "completed", extra = {}) => receive("turn/completed", { threadId: "thread", turn: { id: "turn", status, ...extra } });
  return { session, send, finish };
}

const messages = () => vi.mocked(handle).mock.calls.map(([, , message]) => message);
const block = (type: string, props: object) => ({ type, message: { content: [props] } });
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getThread).mockReturnValue([{ kind: "tool", id: "call", name: "Bash", at: 0, action: "", summary: "" }]);
  vi.mocked(handle).mockImplementation((_, session, msg) => {
    if (msg.type === "assistant") {
      for (const part of msg.message.content) if (part.type === "tool_use") session.toolIndex.set(part.id, 0);
    }
  });
});

describe("Codex app-server transcript", () => {
  it("streams text, stores the complete assistant message once, and ignores other turns and threads", async () => {
    const { send, finish } = setup();
    const item = { id: "a", type: "agentMessage", text: "Hello" };
    await send("item/completed", { threadId: "subagent", item });
    await send("item/completed", { turnId: "previous", item });
    await send("item/started", { item });
    await send("item/agentMessage/delta", { delta: "Hel" });
    await send("item/completed", { item });
    await send("item/completed", { item });
    expect(await finish()).toBe(true);
    expect(await finish()).toBe(false);
    await send("item/completed", { item: { ...item, id: "late" } });
    expect(publish).toHaveBeenCalledExactlyOnceWith({ cardId: "card", type: "delta", text: "Hel" });
    expect(messages()).toMatchObject([
      block("assistant", { type: "text", text: "Hello" }),
      expect.objectContaining({ type: "result", is_error: false, result: "Hello", session_id: "thread" }),
    ]);
  });

  it.each([
    ["completed", 0, " hi\n", "hi", false],
    ["completed", 0, "", "Exited with code 0.", false],
    ["failed", 3, null, "Exited with code 3.", true],
    ["completed", 2, null, "Exited with code 2.", true],
    ["declined", null, null, "", true],
  ])("turns %s command with exit %s into one Bash use and one result", async (status, exitCode, aggregatedOutput, content, isError) => {
    const { send } = setup();
    const item = { id: "cmd", type: "commandExecution", command: "pwd", status, exitCode, aggregatedOutput };
    await send("item/started", { item });
    await send("item/started", { item });
    await send("item/completed", { item });
    expect(messages()).toMatchObject([
      block("assistant", { type: "tool_use", name: "Bash", id: "cmd", input: { command: "pwd" } }),
    ]);
    expect(replaceThreadItem).toHaveBeenCalledExactlyOnceWith("card", 0, expect.objectContaining({ result: content, isError }));
  });

  it("files the MCP result text through the shared tool-result path when the start was missed", async () => {
    const { send } = setup();
    const content = [{ type: "text", text: "Screenshot" }, { type: "image", mimeType: "image/png", data: "AA==" }];
    await send("item/completed", { item: { type: "mcpToolCall", id: "snap", server: "browser", tool: "screenshot", arguments: { selector: "main" }, result: { content } } });
    expect(messages()).toMatchObject([
      block("assistant", { type: "tool_use", id: "snap", name: "mcp__browser__screenshot", input: { selector: "main" } }),
    ]);
    expect(replaceThreadItem).toHaveBeenCalledExactlyOnceWith("card", 0, expect.objectContaining({ result: "Screenshot", isError: false }));
  });

  it("records the MCP error as the tool result and accepts an empty result", async () => {
    const { send } = setup();
    const item = { type: "mcpToolCall", id: "t", server: "browser", tool: "open_url", result: null, status: "failed" };
    await send("item/completed", { item: { ...item, error: { message: "Page closed" } } });
    await send("item/completed", { item: { ...item, id: "u" } });
    expect(replaceThreadItem).toHaveBeenNthCalledWith(1, "card", 0, expect.objectContaining({ result: "Page closed", isError: true }));
    expect(replaceThreadItem).toHaveBeenNthCalledWith(2, "card", 0, expect.objectContaining({ result: "", isError: true }));
  });

  it.each([
    ["open_url", "Opened.", false, true],
    ["open_url", "Failed", true, false],
    ["focus", "Reloaded; focused #review", false, true],
    ["focus", "Focused #review", false, false],
  ])("counts a successful pane open or reload (%s, %s)", async (tool, text, isError, shown) => {
    const { send, session } = setup();
    const item = { type: "mcpToolCall", id: "pane", server: "browser", tool, result: { content: [{ type: "text", text }], isError } };
    await send("item/completed", { item });
    expect(!!session.openedPane).toBe(shown);
  });

  it("waits for whole-message redaction on cards that use vault values", async () => {
    vi.mocked(usesSecrets).mockReturnValue(true);
    const { send } = setup();
    await send("item/agentMessage/delta", { delta: "part" });
    expect(publish).not.toHaveBeenCalled();
  });

  it("labels a command without a display string", async () => {
    const { send } = setup();
    await send("item/started", { item: { type: "commandExecution", id: "c" } });
    expect(messages()[0]).toMatchObject(block("assistant", { name: "Bash", input: { command: "Codex command" } }));
  });

  it("records changed paths on the owning card", async () => {
    const { send } = setup();
    vi.mocked(getCard).mockReturnValue({ touchedFiles: ["/project/already"] } as Card);
    await send("item/completed", { item: { type: "fileChange", id: "empty" } });
    const changes = [{ path: "already" }, { path: "a.ts" }, { path: "../sibling" }];
    await send("item/completed", { item: { type: "fileChange", id: "edit", changes } });
    expect(updateCard).toHaveBeenCalledExactlyOnceWith("card", { touchedFiles: ["/project/a.ts", "/project/already"] });
  });

  it("keeps token totals for the current model", async () => {
    const { send, finish } = setup("gpt-6");
    const total = { inputTokens: 17, outputTokens: 3, cachedInputTokens: 4, cacheWriteInputTokens: 2 };
    await send("thread/tokenUsage/updated", { tokenUsage: { total: { ...total, inputTokens: 12 } } });
    await send("thread/tokenUsage/updated", { tokenUsage: { total, last: { ...total, inputTokens: 5 } } });
    await send("thread/tokenUsage/updated", {});
    await finish();
    expect(messages()[0]).toMatchObject({ modelUsage: { "gpt-6": { inputTokens: 17, outputTokens: 3, cacheReadInputTokens: 4, cacheCreationInputTokens: 2 } } });
  });

  it("keeps failed turns' actual reason in the shared result handler", async () => {
    const { finish } = setup();
    await finish("failed", { error: { message: "Your usage limit was reached." } });
    expect(messages()[0]).toMatchObject({ type: "result", subtype: "error_execution", is_error: true, result: "Your usage limit was reached." });
  });

  it("supplies a fallback error and recognizes interrupts", async () => {
    await setup().finish("failed");
    const { finish, session } = setup();
    await finish("interrupted");
    expect(session.stopping).toBe(true);
    expect(messages()[0]).toMatchObject({ is_error: true, result: "Codex turn failed." });
    expect(messages()[1]).toMatchObject({ is_error: false, result: "Stopped" });
  });

  it("ignores incomplete, unknown and unowned items", async () => {
    const { send, session } = setup();
    await send("item/completed", {});
    await send("item/completed", { item: { id: "p", type: "plan" } });
    await send("turn/started", {});
    await send("turn/completed", { turn: { id: "previous", status: "completed" } });
    session.cardId = null;
    await send("item/completed", { item: { id: "a", type: "agentMessage", text: "Hi" } });
    expect(messages()).toMatchObject([]);
  });
});
