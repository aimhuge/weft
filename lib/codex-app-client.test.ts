import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLI_CLOSE_GRACE_MS } from "./cli-turn";
import type { CliProcess } from "./cli-process";
import { CODEX_RPC_TIMEOUT_MS, CodexAppClient } from "./codex-app-client";

function rig(tail = "") {
  const proc = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), end: vi.fn(), stderrTail: () => tail,
  });
  const sent: { method?: string; id?: number; params?: unknown; result?: unknown; error?: unknown }[] = [];
  proc.stdin.on("data", (chunk: Buffer) => sent.push(JSON.parse(chunk.toString()) as (typeof sent)[number]));
  const notify = vi.fn();
  const client = new CodexAppClient(proc as unknown as CliProcess, notify);
  const receive = (packet: object) => proc.stdout.write(JSON.stringify(packet) + "\n");
  return { proc, sent, notify, client, receive };
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

describe("Codex app-server stdio", () => {
  it.each(["1.2.3", undefined])("negotiates experimental hook metadata with build version %s", async (version) => {
    vi.stubEnv("NEXT_PUBLIC_APP_VERSION", version);
    const { client, sent, receive } = rig();
    const init = client.initialize();
    expect(sent[0]).toMatchObject({ method: "initialize", params: { clientInfo: { version: version ?? "0.0.0" }, capabilities: { experimentalApi: true } } });
    receive({ id: 1, result: {} });
    await init;
    expect(sent[1]).toMatchObject({ method: "initialized" });
    client.close();
  });

  it("declines unhandled approvals and settles the client request with the same id", async () => {
    const { client, receive, sent, notify } = rig();
    const pending = client.request("turn/start", {});
    const serverCalls = [
      ["item/commandExecution/requestApproval", { decision: "decline" }],
      ["item/fileChange/requestApproval", { decision: "decline" }],
      ["execCommandApproval", { decision: "abort" }],
      ["applyPatchApproval", { decision: "abort" }],
      ["item/permissions/requestApproval", { permissions: {}, scope: "turn" }],
      ["mcpServer/elicitation/request", { action: "decline", content: null, _meta: null }],
      ["item/tool/requestUserInput", { answers: {} }],
    ] as const;
    for (const [method] of serverCalls) receive({ id: 1, method });
    receive({ id: 2, method: "unsupported" });
    receive({ method: "turn/started" });
    receive({ id: 1, result: "ok" });
    await expect(pending).resolves.toBe("ok");
    await vi.waitFor(() => expect(sent).toHaveLength(9));
    for (const [, result] of serverCalls) expect(sent).toContainEqual({ jsonrpc: "2.0", id: 1, result });
    expect(sent.find((message) => message.id === 2)?.error).toMatchObject({ message: "Weft does not implement unsupported." });
    expect(notify).toHaveBeenCalledWith("turn/started", {});
    client.close();
  });

  it("drains trailing notifications on EOF before rejecting pending calls", async () => {
    const { proc, client, receive, notify } = rig("Codex exited");
    const request = expect(client.request("turn/start", {})).rejects.toThrow("Codex exited");
    proc.emit("exit", 1, null);
    receive({ method: "turn/completed", params: { threadId: "thread" } });
    proc.stdout.end();
    await request;
    expect((await client.closed).message).toBe("Codex exited");
    expect(notify).toHaveBeenCalledWith("turn/completed", { threadId: "thread" });
    client.close();
    expect(proc.end).toHaveBeenCalledTimes(1);
  });

  it("bounds an unacknowledged control request", async () => {
    vi.useFakeTimers();
    const { client, proc } = rig();
    const pending = expect(client.request("turn/steer", {})).rejects.toThrow("timed out acknowledging turn/steer");
    await vi.advanceTimersByTimeAsync(CODEX_RPC_TIMEOUT_MS);
    await pending;
    expect(proc.end).toHaveBeenCalledOnce();
  });

  it("answers a side request and drops a slow one without closing the connection", async () => {
    vi.useFakeTimers();
    const { client, proc, sent, receive } = rig();
    const listed = client.aside<{ data: unknown[] }>("model/list", { limit: 100 });
    expect(sent[0]).toMatchObject({ method: "model/list", params: { limit: 100 } });
    receive({ id: sent[0]!.id, result: { data: [] } });
    await expect(listed).resolves.toEqual({ data: [] });
    const slow = expect(client.aside("model/list", {}, 50)).rejects.toThrow("took too long to answer model/list");
    await vi.advanceTimersByTimeAsync(50);
    await slow;
    expect(proc.end).not.toHaveBeenCalled();
  });

  it("releases inherited pipes after the app-server exits", async () => {
    vi.useFakeTimers();
    const { proc, client } = rig();
    proc.emit("exit", 1, null);
    await vi.advanceTimersByTimeAsync(CLI_CLOSE_GRACE_MS);
    expect((await client.closed).message).toContain("disconnected");
    expect(proc.end).toHaveBeenCalledOnce();
  });

  it.each(["stdin", "process", "stdout"])("releases pending requests on %s error", async (source) => {
    const { client, proc } = rig();
    const pending = expect(client.request("thread/start", {})).rejects.toThrow("lost pipe");
    const error = new Error("lost pipe");
    if (source === "stdout") proc.stdout.destroy(error);
    else if (source === "stdin") proc.stdin.emit("error", error);
    else proc.emit("error", error);
    await pending;
    expect(await client.closed).toBe(error);
    proc.emit("exit", 1, null);
    expect(proc.end).toHaveBeenCalledOnce();
  });
});
