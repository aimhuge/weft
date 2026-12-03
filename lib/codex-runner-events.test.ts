import { expect, it, vi } from "vitest";
import { setupCodex } from "./codex-runner.harness";

const rig = setupCodex();

it("opens one guarded stdio server, reuses the saved conversation and applies the card's current mode each turn", async () => {
  const r = rig();
  const done = r.start();
  await r.active();
  expect(r.peer.calls("thread/start")).toHaveLength(1);
  const launch = r.mocks.spawn.mock.calls[0]![0];
  expect(launch).toMatchObject({ command: "/bin/codex", cwd: "/tmp" });
  expect(launch.args).toContain("app-server");
  expect(launch.args).toContain("stdio://");
  expect(launch.args).toContain('mcp_servers.board.bearer_token_env_var="WEFT_MCP_TOKEN"');
  expect(launch.env.WEFT_MCP_TOKEN).toBeTruthy();
  expect(launch.env.WEFT_GUARD_TOKEN).toBe("test");
  expect(r.assertThreadGuards).toHaveBeenCalledWith(expect.anything(), "saved-thread");
  expect(r.mocks.card).toMatchObject({ sessionId: "saved-thread", warm: true });
  r.peer.complete();
  await r.result();
  expect(r.peer.end).not.toHaveBeenCalled();
  r.mocks.card.permissionMode = "acceptEdits";
  r.session.inbox.push("next");
  await r.active();
  expect(r.peer.calls("turn/start")).toMatchObject([
    { threadId: "saved-thread", sandboxPolicy: { type: "readOnly" } },
    { threadId: "saved-thread", sandboxPolicy: { type: "workspaceWrite" } },
  ]);
  expect(r.mocks.spawn).toHaveBeenCalledTimes(1);
  r.peer.complete();
  r.session.inbox.close();
  await done;
  expect(r.mocks.closeGuards).toHaveBeenCalledOnce();
  expect(r.peer.end).toHaveBeenCalledOnce();
});

it("steers the active turn and waits for interruption before running another message", async () => {
  const r = rig();
  void r.start();
  await r.active();
  await r.session.codexTurn!.steer("also check the size");
  expect(r.peer.calls("turn/steer")).toMatchObject([{ expectedTurnId: "1", input: [{ type: "text", text: "also check the size" }] }]);
  let stopped = false;
  const stop = r.session.codexTurn!.interrupt().then(() => { stopped = true; });
  await vi.waitFor(() => expect(r.peer.calls("turn/interrupt")).toEqual([{ threadId: "saved-thread", turnId: "1" }]));
  expect(stopped).toBe(false);
  r.peer.complete("1", "interrupted");
  await stop;
  expect(r.session.codexTurn).toBeUndefined();
  r.session.inbox.push("again");
  await r.active();
  expect(r.peer.calls("turn/start")).toHaveLength(2);
  expect(r.peer.calls("thread/start")).toHaveLength(1);
});

it("files a fast reply and its final result in order when notifications beat the turn/start response", async () => {
  const r = rig();
  r.peer.respond = ({ method }) => {
    if (method === "turn/start") {
      r.peer.notify("item/completed", { turnId: "1", item: { type: "agentMessage", id: "a", text: "Pagination works." } });
      r.peer.complete("1");
    }
    return false;
  };
  const done = r.start();
  r.session.inbox.close();
  await done;
  expect(r.mocks.handled.map((msg) => msg.type)).toEqual(["assistant", "result"]);
  expect(r.mocks.handled[1]?.result).toBe("Pagination works.");
});
