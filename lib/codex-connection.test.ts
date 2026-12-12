// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { setupCodex } from "./codex-runner.harness";
import { spawnCli } from "./cli-process";
import { bridgeServer } from "./mcp-bridge";
import { restartTurn } from "./restart";
import { stop } from "./runner";
import { sessions } from "./runner-state";
import * as credentials from "./secret-run";

// The rig starts the actual Codex driver with an in-memory stdio peer. Let the board's
// Restart lookup reuse that registered driver, and keep the restarted card's pane in memory.
vi.mock("./runner-session", () => ({ currentSession: (id: string) => sessions.get(id) }));
vi.mock("./show", () => ({ showStarter: () => Promise.resolve() }));

const rig = setupCodex();
afterEach(() => {
  sessions.delete("card");
  vi.restoreAllMocks();
});

it("drops its guards and bridge if the child cannot spawn", async () => {
  const r = rig();
  let token = "";
  vi.mocked(spawnCli).mockImplementationOnce((opts) => {
    token = opts.env.WEFT_MCP_TOKEN as string;
    throw new Error("Missing Codex executable");
  });
  await expect(r.start()).rejects.toThrow("Missing Codex executable");
  expect(r.mocks.closeGuards).toHaveBeenCalledOnce();
  expect(token).toBeTruthy();
  expect(bridgeServer(token, "board")).toBeUndefined();
});

it("grants MCP access during the turn, suspends it between messages and revokes it on exit", async () => {
  const r = rig();
  const done = r.start();
  await r.active();
  const token = vi.mocked(spawnCli).mock.calls[0]![0].env.WEFT_MCP_TOKEN as string;
  expect(bridgeServer(token, "board")).toBeDefined();
  r.peer.complete();
  await r.result();
  expect(bridgeServer(token, "board")).toBeUndefined();
  r.session.inbox.push("next");
  await r.active();
  expect(bridgeServer(token, "board")).toBeDefined();
  r.peer.complete();
  r.session.inbox.close();
  await done;
  expect(bridgeServer(token, "board")).toBeUndefined();
});

it.each([
  ["thread/start", "thread"],
  ["turn/start", "turn"],
])("rejects a %s response without an ID", async (method, name) => {
  const r = rig();
  r.peer.respond = (request) => {
    if (request.method !== method) return false;
    r.peer.packet({ id: request.id, result: {} });
    return true;
  };
  await expect(r.start()).rejects.toThrow(`Codex returned no ${name} ID.`);
  expect(r.mocks.handled).toHaveLength(0);
  expect(r.peer.end).toHaveBeenCalledOnce();
});

it("keeps the saved thread ID when a resume fails for a reason other than missing history", async () => {
  const r = rig();
  r.session.spec.sessionId = "saved";
  r.peer.respond = (request) => {
    if (request.method !== "thread/resume") return false;
    r.peer.packet({ id: request.id, error: { message: "Account login required" } });
    return true;
  };
  await expect(r.start()).rejects.toThrow("Account login required");
  expect(r.session.spec.sessionId).toBe("saved");
  expect(r.peer.calls("thread/start")).toHaveLength(0);
  expect(r.peer.calls("turn/start")).toHaveLength(0);
});

it("ignores a subagent's terminal notification and a stale completion on the main thread", async () => {
  const r = rig();
  const done = r.start();
  await r.active();
  r.peer.notify("turn/completed", { threadId: "subagent", turn: { id: "1", status: "completed" } });
  r.peer.complete("stale");
  r.peer.notify("item/completed", { turnId: "1", item: { id: "reply", type: "agentMessage", text: "Still here." } });
  await vi.waitFor(() => expect(r.mocks.handled).toHaveLength(1));
  expect(r.session.codexTurn).toBeDefined();
  r.peer.complete();
  r.session.inbox.close();
  await done;
  expect(r.mocks.handled[1]).toMatchObject({ type: "result", result: "Still here." });
});

it("fails an acknowledged interrupt if the server disconnects before turn completion", async () => {
  const r = rig();
  const done = r.start();
  await r.active();
  const stopped = r.session.codexTurn!.interrupt();
  void stopped.catch(() => {});
  await vi.waitFor(() => expect(r.peer.calls("turn/interrupt")).toHaveLength(1));
  r.peer.stdout.end();
  await expect(stopped).rejects.toThrow("disconnected");
  await expect(done).rejects.toThrow("disconnected");
});

it("surfaces a failed transcript write and closes the process", async () => {
  const r = rig();
  const done = r.start();
  await r.active();
  vi.spyOn(credentials, "redactStored").mockRejectedValueOnce(new Error("Transcript write failed."));
  r.peer.notify("item/completed", { turnId: "1", item: { id: "reply", type: "agentMessage", text: "working" } });
  await expect(done).rejects.toThrow("Transcript write failed.");
  expect(r.peer.end).toHaveBeenCalledOnce();
});

it("lets Restart wait for a public Stop and replay the last prompt on the same process", async () => {
  const r = rig();
  Object.assign(r.mocks.card, { backend: "codex", cwd: "/tmp", title: "Example" });
  r.mocks.history.push({ kind: "user", text: "Original prompt", at: 0 });
  sessions.set("card", r.session);
  r.session.done = r.start("Original prompt");
  await r.active();
  const stopped = stop("card");
  const restarted = restartTurn("card");
  await vi.waitFor(() => expect(r.peer.calls("turn/interrupt")).toHaveLength(1));
  expect(r.peer.calls("turn/start")).toHaveLength(1);
  r.peer.complete("1", "interrupted");
  await stopped;
  await restarted;
  await r.active();
  expect(r.peer.calls("turn/start")).toHaveLength(2);
  expect(JSON.stringify(r.peer.calls("turn/start")[1]?.input)).toContain("Original prompt");
  expect(r.mocks.spawn).toHaveBeenCalledOnce();
});

it("drains a complete final reply before a disconnect in the same batch", async () => {
  const r = rig();
  const done = r.start();
  await r.active();
  r.peer.notify("item/completed", { turnId: "1", item: { id: "final", type: "agentMessage", text: "Finished." } });
  r.peer.complete();
  r.peer.stdout.end();
  await done;
  expect(r.mocks.handled.map((msg) => msg.type)).toEqual(["assistant", "result"]);
  expect(r.mocks.handled[1]?.result).toBe("Finished.");
});

it("asks Codex for its model list once the thread is open, without waiting on it", async () => {
  const r = rig();
  void r.start();
  await r.active();
  expect(r.mocks.refreshModels).toHaveBeenCalledOnce();
  expect(r.mocks.refreshModels.mock.calls[0]![0]).toHaveProperty("aside");
});
