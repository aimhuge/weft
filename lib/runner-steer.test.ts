import { describe, expect, it, vi } from "vitest";
import { AcpError } from "./acp-client";
import { hooks, type Session } from "./runner-state";
import type { Card } from "./types";

vi.mock("./runner-state", () => ({ hooks: {}, errorText: (value: Error) => value.message }));

const appendThread = vi.fn<(id: string, item: unknown) => void>();
const getCard = vi.fn<() => Card | undefined>();
const updateCard = vi.fn();
vi.mock("./store", () => ({
  appendThread: (id: string, item: unknown) => appendThread(id, item),
  getCard: () => getCard(),
  updateCard: (id: string, patch: unknown) => updateCard(id, patch) as Card,
}));
const { stripEnvBlock } = await import("./env-block");
const push = vi.fn<(text: string, uuid?: string) => void>();

const { canSteer, steer, waitingInCli } = await import("./runner-steer");

const session = (over: Partial<Session> = {}, spec: Partial<Session["spec"]> = {}) =>
  ({ busy: true, stopping: false, spec: { backend: "claude", ...spec }, inbox: { push }, ...over }) as unknown as Session;

describe("canSteer", () => {
  it("takes a message mid-turn on a running Claude Code or puku turn", () => {
    expect(canSteer(session())).toBe(true);
    expect(canSteer(session({}, { backend: "puku" }))).toBe(true);
  });

  it("not when idle, stopping, the copilot, a starting Codex turn or Goose", () => {
    expect(canSteer(undefined)).toBe(false);
    expect(canSteer(session({ busy: false }))).toBe(false);
    expect(canSteer(session({ stopping: true }))).toBe(false);
    expect(canSteer(session({}, { copilot: true }))).toBe(false);
    expect(canSteer(session({}, { backend: "codex" }))).toBe(false);
    expect(canSteer(session({}, { backend: "goose" }))).toBe(false);
  });
});

describe("steer", () => {
  it("pushes what the CLI gets with an id, and shows your text in the thread marked mid-turn", () => {
    const s = session();
    steer("c1", s, "skip it", "skip it\n\n(shell output)");
    expect(push.mock.calls[0]?.[0]).toMatch(/^<weft-env>\nhost: /);
    expect(stripEnvBlock(push.mock.calls[0]?.[0] ?? "")).toBe("skip it\n\n(shell output)");
    expect(s.steered).toEqual(new Set([push.mock.calls[0]?.[1]]));
    expect(appendThread).toHaveBeenCalledWith("c1", expect.objectContaining({ kind: "user", text: "skip it", midTurn: true }));
    steer("c1", s, "and this");
    expect(stripEnvBlock(push.mock.calls[1]?.[0] ?? "")).toBe("and this");
    expect(s.steered?.size).toBe(2);
  });
});

describe("steering an active Codex turn", () => {
  const send = vi.fn<(text: string) => Promise<void>>();
  const turn = { steer: send, interrupt: vi.fn() };
  const active = () => session({ codexTurn: turn }, { backend: "codex" });

  it("shows the message once app-server accepts it", async () => {
    getCard.mockReturnValue({ id: "c1" } as Card);
    send.mockResolvedValue(undefined);
    expect(canSteer(active())).toBe(true);
    steer("c1", active(), "adjust that", "context and adjust that");
    await Promise.resolve();
    expect(stripEnvBlock(send.mock.lastCall![0])).toBe("context and adjust that");
    expect(appendThread).toHaveBeenLastCalledWith("c1", expect.objectContaining({ text: "adjust that", midTurn: true }));
  });

  it("holds a rejected message for the next turn when the addressed turn just ended", async () => {
    getCard.mockReturnValue({ id: "c1" } as Card);
    hooks.sendHeld = vi.fn();
    send.mockRejectedValue(new AcpError("no active turn to steer", -32600));
    steer("c1", active(), "too late");
    await Promise.resolve();
    expect(updateCard).toHaveBeenLastCalledWith("c1", { scheduled: [expect.objectContaining({ afterTurn: true, text: "too late" })] });
    expect(hooks.sendHeld).toHaveBeenCalledWith("c1");
  });

  it("records an unconfirmed message on a broken connection without replaying it", async () => {
    getCard.mockReturnValue({ id: "c1" } as Card);
    send.mockRejectedValue(new Error("transport closed"));
    steer("c1", active(), "check status");
    await Promise.resolve();
    expect(appendThread.mock.calls.at(-2)).toEqual(["c1", expect.objectContaining({ text: "check status" })]);
    expect(appendThread.mock.lastCall).toEqual(["c1", expect.objectContaining({ isError: true, text: "Codex did not confirm the mid-turn message: transport closed" })]);
  });

  it.each([true, false])("ignores the reply if the card was deleted (accepted %s)", async (accepted) => {
    getCard.mockReturnValue(undefined);
    appendThread.mockClear();
    if (accepted) send.mockResolvedValue(undefined);
    else send.mockRejectedValue(new AcpError("no active turn to steer", -32600));
    steer("gone", active(), "last message");
    await Promise.resolve();
    expect(appendThread).not.toHaveBeenCalled();
  });
});

describe("waitingInCli", () => {
  it("nothing sent mid-turn: nothing waits", () => {
    expect(waitingInCli(session(), ["a"])).toBe(false);
  });

  it("drops what the turn took in, and says whether any is left", () => {
    const s = session({ steered: new Set(["a", "b"]) });
    expect(waitingInCli(s, ["p", "a"])).toBe(true);
    expect(waitingInCli(s, ["b"])).toBe(false);
  });

  it("a result that doesn't list them counts them as taken in", () => {
    const s = session({ steered: new Set(["a"]) });
    expect(waitingInCli(s, undefined)).toBe(false);
    expect(s.steered?.size).toBe(0);
  });
});
