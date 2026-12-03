import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { registerWorkerCliPort } from "./codex-bridge-port";
import { postGuard } from "./cli-guard-http";
import { postMcp } from "./cli-mcp-http";
import { guardTurn } from "./guards/turn";
import { bridgeToken } from "./mcp-bridge";

// Only the two authenticated endpoints a worker's Codex needs. Both execute in the daemon so
// they share the runner's real guard and MCP registrations. No other board routes are served.
async function serve(input: http.IncomingMessage, output: http.ServerResponse) {
  const path = input.url ?? "";
  const mcp = /^\/api\/mcp\/([a-zA-Z0-9_-]+)$/.exec(path)?.[1];
  const event = /^\/api\/guards\/codex\/(PreToolUse|PostToolUse)$/.exec(path)?.[1];
  if (!mcp && !event) { output.writeHead(404).end(); return; }
  if (input.method !== "POST") { output.writeHead(405, { allow: "POST" }).end(); return; }
  // Refuse unknown hook tokens before reading the payload. MCP checks its bearer before its transport reads.
  if (event && !guardTurn(bridgeToken(input.headers.authorization ?? null), "codex")) {
    output.writeHead(401).end();
    return;
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(input.headers)) {
    if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
  }
  const abort = new AbortController();
  output.once("close", () => abort.abort());
  const req = new Request(`http://127.0.0.1${path}`, {
    method: "POST", headers, body: Readable.toWeb(input) as BodyInit, duplex: "half", signal: abort.signal,
  } as RequestInit);
  const response = mcp ? await postMcp(req, mcp) : await postGuard(req, "codex", event as string);
  output.writeHead(response.status, Object.fromEntries(response.headers));
  output.end(Buffer.from(await response.arrayBuffer()));
}

export async function startWorkerCliHttp() {
  const server = http.createServer((req, res) => {
    void serve(req, res).catch(() => { res.destroy(); });
  });
  const ready = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await ready;
  const { port } = server.address() as AddressInfo;
  const revoke = registerWorkerCliPort(port);
  return {
    port,
    close: () => {
      revoke();
      server.close();
      server.closeAllConnections();
    },
  };
}
