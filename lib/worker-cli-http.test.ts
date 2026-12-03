import http from "node:http";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { codexBridgePort } from "./codex-bridge-port";
import { openGuards } from "./guards/turn";
import { openBridge } from "./mcp-bridge";
import type { Session } from "./runner-state";
import { startWorkerCliHttp } from "./worker-cli-http";

const close: (() => void)[] = [];
afterEach(() => {
  while (close.length) close.pop()?.();
  vi.unstubAllEnvs();
});

async function listen() {
  vi.stubEnv("WEFT_WORKER", "1");
  const server = await startWorkerCliHttp();
  close.push(server.close);
  return `http://127.0.0.1:${server.port}`;
}

const post = (url: string, token: string, payload: unknown) => fetch(url, {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
  body: JSON.stringify(payload),
});

it("gives workers their own port, separate from desktop, until shutdown", async () => {
  vi.stubEnv("PORT", "9999");
  vi.stubEnv("WEFT_WORKER", "0");
  expect(codexBridgePort()).toBe("9999");
  vi.stubEnv("WEFT_WORKER", "1");
  expect(codexBridgePort()).toBe("");
  const first = await startWorkerCliHttp();
  close.push(first.close);
  const second = await startWorkerCliHttp();
  close.push(second.close);
  first.close();
  expect(codexBridgePort()).toBe(String(second.port));
  expect(process.env.PORT).toBe("9999");
  second.close();
  expect(codexBridgePort()).toBe("");
});

it("calls a worker MCP tool through the real HTTP transport and refuses revoked or foreign tokens", async () => {
  const url = (await listen()) + "/api/mcp/probe";
  const bridge = openBridge(() => ({ probe: createSdkMcpServer({ name: "probe", version: "1",
    tools: [tool("ping", "returns its input", { value: z.string() }, ({ value }) => Promise.resolve({ content: [{ type: "text", text: value }] }))],
  }) }));
  close.push(bridge.close);
  const call = { id: 1, jsonrpc: "2.0", method: "tools/call", params: { name: "ping", arguments: { value: "reachable" } } };
  const response = await post(url, bridge.token, call);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ result: { content: [{ text: "reachable" }] } });
  const foreignHost = await new Promise<number | undefined>((resolve, reject) => {
    const req = http.request(url, { method: "POST", headers: { host: "not-local.example", authorization: `Bearer ${bridge.token}` } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
    req.end("{}");
  });
  expect(foreignHost).toBe(403);
  expect((await post(url, "other", call)).status).toBe(401);
  bridge.close();
  expect((await post(url, bridge.token, call)).status).toBe(401);
});

it("runs the worker's guard set and rejects idle or revoked hook credentials", async () => {
  const origin = await listen();
  const cwd = process.cwd();
  const session = { cardId: "worker-card", abort: new AbortController(), spec: { cwd, backend: "codex", permissionMode: "auto" }, pending: [] } as unknown as Session;
  let enabled = true;
  const guards = openGuards(session, "codex", codexBridgePort(), () => enabled);
  close.push(guards.close);
  const url = `${origin}/api/guards/codex/PreToolUse`;
  expect(url).toBe(guards.url + "/codex/PreToolUse");
  const payload = { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "git reset --hard" }, cwd };
  expect(await (await post(url, guards.token, payload)).json()).toMatchObject({ hookSpecificOutput: { permissionDecision: "deny" } });
  enabled = false;
  expect((await post(url, guards.token, payload)).status).toBe(401);
  guards.close();
  expect((await post(url, guards.token, payload)).status).toBe(401);
});

it("serves only Codex hooks and MCP POST requests", async () => {
  const origin = await listen();
  for (const path of ["/api/cards", "/api/guards/antigravity/PreInvocation", "/api/mcp/probe/other", "/"]) {
    expect((await fetch(origin + path)).status).toBe(404);
  }
  expect((await fetch(origin + "/api/mcp/probe")).status).toBe(405);
});
