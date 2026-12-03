import { expect, it, vi } from "vitest";
import { setupCodex } from "./codex-runner.harness";

const rig = setupCodex();

it.each([false, true])("reopens an existing conversation, fork %s", async (forkSession) => {
  const r = rig();
  r.session.spec.sessionId = "previous";
  r.session.spec.forkSession = forkSession;
  void r.start();
  await r.active();
  expect(r.peer.calls(forkSession ? "thread/fork" : "thread/resume")).toEqual([{ threadId: "previous" }]);
  expect(r.peer.calls("thread/start")).toHaveLength(0);
});

it("recovers a missing saved conversation with the card history before sending work", async () => {
  const r = rig();
  r.session.spec.sessionId = "lost";
  r.mocks.history.push({ kind: "user", text: "Finish the pagination fix", at: 1 });
  r.peer.respond = (req) => {
    if (req.method !== "thread/resume") return false;
    r.peer.packet({ id: req.id, error: { message: "no rollout found for thread id lost" } });
    return true;
  };
  void r.start("continue");
  await r.active();
  const prompt = JSON.stringify(r.peer.calls("turn/start")[0]?.input);
  expect(prompt).toContain("The saved Codex session is unavailable");
  expect(prompt).toContain("Finish the pagination fix");
  expect(r.peer.calls("thread/start")).toHaveLength(1);
});

it("releases the bridge and process when guard verification fails before the first turn", async () => {
  const r = rig();
  vi.mocked(r.assertThreadGuards).mockRejectedValueOnce(new Error("Hook is untrusted"));
  await expect(r.start()).rejects.toThrow("Hook is untrusted");
  expect(r.peer.calls("turn/start")).toHaveLength(0);
  expect(r.mocks.closeGuards).toHaveBeenCalledOnce();
  expect(r.peer.end).toHaveBeenCalledOnce();
});

it("propagates a mid-turn disconnect without replaying work, and releases turn controls", async () => {
  const r = rig();
  const done = r.start();
  await r.active();
  r.peer.stderrTail = () => "connection failed";
  r.peer.stdout.end();
  await expect(done).rejects.toThrow("connection failed");
  expect(r.session.codexTurn).toBeUndefined();
  expect(r.peer.calls("turn/start")).toHaveLength(1);
});

it("frees the idle adapter if the app-server exits between turns", async () => {
  const r = rig();
  const done = r.start();
  await r.active();
  r.peer.complete();
  await r.result();
  r.peer.stdout.end();
  await done;
  expect(r.mocks.closeGuards).toHaveBeenCalledOnce();
});

it("releases a session stopped during startup without starting work", async () => {
  const r = rig();
  r.peer.respond = ({ method }) => method === "initialize";
  const done = r.start();
  await vi.waitFor(() => expect(r.peer.calls("initialize")).toHaveLength(1));
  r.session.inbox.close();
  r.session.abort.abort();
  await done;
  expect(r.peer.calls("turn/start")).toHaveLength(0);
  expect(r.peer.end).toHaveBeenCalledOnce();
});
