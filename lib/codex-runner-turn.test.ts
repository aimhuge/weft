// @vitest-environment node
// What lib/codex-runner.ts does when a `codex exec` turn dies before finishing: the stderr tail, the
// exit code or signal it names, a spawn that fails, and the abort that makes it say nothing. The
// turn-loop happy paths are in lib/codex-runner-events.test.ts; the fake child and mocks are shared
// through lib/codex-runner.harness.ts.
import { describe, expect, it, vi } from "vitest";
import { EXE, setupCodex } from "./codex-runner.harness";

const s = await vi.hoisted(async () => (await import("./codex-runner.harness")).codexState());

vi.mock("./guards/turn", async (o) => (await import("./codex-runner.harness")).guardsTurnMock(o));
vi.mock("./runner-turn", async () => (await import("./codex-runner.harness")).runnerTurnMock(s));
vi.mock("./store", async () => (await import("./codex-runner.harness")).storeMock(s));
vi.mock("./weft-mcp", async () => (await import("./codex-runner.harness")).weftMcpMock());
vi.mock("node:child_process", async () => (await import("./codex-runner.harness")).childProcessMock(s));
vi.mock("./settings", async (o) => (await import("./codex-runner.harness")).settingsMock(o));

const rig = setupCodex(s);

const event = (payload: Record<string, unknown>) => JSON.stringify(payload);

describe("a turn that dies mid-way", () => {
  it("recovers a missing saved Codex session once using the recent Weft conversation", async () => {
    const r = rig();
    r.session.sessionId = "missing-session";
    s.threads.set("card-1", [{ kind: "user", text: "Finish the pagination fix", at: 0 }]);
    const promise = r.codex.driveCodex(r.session, EXE);
    r.session.inbox.push("continue");
    await vi.waitFor(() => expect(s.spawned).toHaveLength(1));
    expect(r.opts().args).toContain("resume");
    expect(String(r.child().stdin.read())).toContain("Finish the pagination fix");
    r.child().stderr.write("Error: thread/resume failed: no rollout found for thread id missing-session\n");
    r.child().run(s, [], { code: 1 });
    await vi.waitFor(() => expect(s.spawned).toHaveLength(2));
    expect(r.opts().args).not.toContain("resume");
    const prompt = String(r.child().stdin.read());
    expect(prompt).toContain("The saved Codex session is unavailable");
    expect(prompt).toContain("Finish the pagination fix");
    r.child().run(s, [event({ type: "thread.started", thread_id: "new-session" }), event({ type: "turn.completed" })]);
    await r.finish(promise);
    expect(s.cards.get("card-1")?.sessionId).toBe("new-session");
  });

  it("does not replay a turn that started, even when the failure mentions a missing thread", async () => {
    const r = rig();
    r.session.sessionId = "saved-session";
    await r.run([
      event({ type: "turn.started" }),
      event({ type: "turn.failed", error: { message: "no rollout found for thread id other-session" } }),
    ]);
    expect(s.spawned).toHaveLength(1);
    expect(s.handled.at(-1)?.msg.errors).toEqual(["no rollout found for thread id other-session"]);
  });

  it("keeps the queued turn behind Codex shutdown and forwards the final reply to the pane fallback", async () => {
    const r = rig();
    const promise = r.codex.driveCodex(r.session, EXE);
    r.session.inbox.push("first");
    r.session.inbox.push("second");
    await vi.waitFor(() => expect(s.spawned).toHaveLength(1));
    r.child().stdout.write(`${event({ type: "item.completed", item: { type: "agent_message", text: "Pagination works." } })}\n`);
    r.child().stdout.write(`${event({ type: "turn.completed" })}\n`);
    await vi.waitFor(() => expect(s.handled).toHaveLength(1));
    expect(s.spawned).toHaveLength(1);
    r.child().run(s, []);
    await vi.waitFor(() => expect(s.spawned).toHaveLength(2));
    expect(s.handled.at(-1)?.msg.result).toBe("Pagination works.");
    r.child().run(s, [event({ type: "turn.completed" })]);
    await r.finish(promise);
  });

  it("throws the CLI's stderr tail when the turn never finished", async () => {
    const r = rig();
    const promise = r.codex.driveCodex(r.session, EXE);
    r.session.inbox.push("do it");
    await vi.waitFor(() => expect(s.spawned.length).toBe(1));
    r.child().stderr.write("stream error: unexpected eof\n");
    r.child().run(s, [], { code: 1 });
    await expect(r.finish(promise)).rejects.toThrow("stream error: unexpected eof");
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("stream error"));
  });

  it("says how the CLI exited when it printed nothing", async () => {
    await expect(rig().start([], { code: 127 })).rejects.toThrow("Codex exited with code 127 without finishing the turn.");
  });

  it("names the signal that killed it", async () => {
    await expect(rig().start([], { code: null, signal: "SIGKILL" })).rejects.toThrow("Codex exited on SIGKILL without finishing the turn.");
  });

  it("throws the spawn error even after a complete turn", async () => {
    s.errorEvent = "spawn codex ENOENT";
    const r = rig();
    const promise = r.codex.driveCodex(r.session, EXE);
    r.session.inbox.push("do it");
    await vi.waitFor(() => expect(s.spawned.length).toBe(1));
    r.child().run(s, [event({ type: "turn.completed" })]);
    await expect(r.finish(promise)).rejects.toThrow("spawn codex ENOENT");
  });

  it("lets a spawn that throws straight through", async () => {
    s.throwOn = "spawn codex EACCES";
    const r = rig();
    r.session.inbox.push("do it");
    await expect(r.codex.driveCodex(r.session, EXE)).rejects.toThrow("spawn codex EACCES");
  });

  it("says nothing when the session was aborted mid-turn", async () => {
    const r = rig();
    const promise = r.codex.driveCodex(r.session, EXE);
    r.session.inbox.push("do it");
    await vi.waitFor(() => expect(s.spawned.length).toBe(1));
    r.session.abort.abort();
    r.child().run(s, [], { code: null, signal: "SIGTERM" });
    await expect(r.finish(promise)).resolves.toBeUndefined();
  });
});
