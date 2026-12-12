// In-memory stdio peer. Requests, notifications, the app client and turn lifecycle use their real wire format.
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { CliProcess } from "./cli-process";
import { spawnCli } from "./cli-process";
import { guardedThreadOptions, assertThreadGuards } from "./codex-app-config";
import { driveCodex } from "./codex-runner";
import { Inbox, type Session } from "./runner-state";
import type { Card, ThreadItem } from "./types";

const mocks = vi.hoisted(() => {
  const card: Partial<Card> = {};
  return { card, history: [] as ThreadItem[], handled: [] as Record<string, unknown>[], closeGuards: vi.fn(), spawn: vi.fn<typeof spawnCli>(), refreshModels: vi.fn() };
});
// The model/list side request has its own tests (lib/codex-models.test.ts); here it would be one more line on the wire.
vi.mock("./codex-models", () => ({ refreshCodexModels: mocks.refreshModels }));
vi.mock("./cli-process", async (original) => ({ ...await original<typeof import("./cli-process")>(), spawnCli: mocks.spawn }));
vi.mock("./weft-mcp", () => ({ weftMcpServers: () => ({ board: { instance: {} } }) }));
vi.mock("./guards/turn", async (original) => ({ ...await original<typeof import("./guards/turn")>(),
  openGuards: () => ({ env: { WEFT_GUARD_TOKEN: "test" }, close: mocks.closeGuards }),
}));
vi.mock("./codex-app-config", async (original) => ({ ...await original<typeof import("./codex-app-config")>(),
  guardedThreadOptions: vi.fn(() => Promise.resolve({})), assertThreadGuards: vi.fn(),
}));
vi.mock("./runner-turn", () => ({ handle: (_id: string, session: Session, msg: Record<string, unknown>) => {
  mocks.handled.push(msg);
  if (msg.type === "result") session.busy = session.stopping = false;
} }));
vi.mock("./store", async (original) => ({ ...await original<typeof import("./store")>(),
  getCard: () => mocks.card, updateCard: (_id: string, patch: object) => Object.assign(mocks.card, patch),
  getThread: () => mocks.history,
}));
vi.mock("./settings", async (original) => ({ ...await original<typeof import("./settings")>(), threadPrompt: () => "THREAD PROMPT" }));

type Request = { id?: number; method: string; params: Record<string, unknown> };
class Peer extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  end = vi.fn(() => this.stdout.end());
  stderrTail = () => "";
  requests: Request[] = [];
  respond?: (request: Request) => boolean;
  threadId = "saved-thread";
  turns = 0;
  constructor() {
    super();
    this.stdin.on("data", (line) => {
      const request = JSON.parse(String(line)) as Request;
      this.requests.push(request);
      if (request.id === undefined || this.respond?.(request)) return;
      let result: object = {};
      if (["thread/start", "thread/fork", "thread/resume"].includes(request.method)) result = { thread: { id: this.threadId } };
      if (request.method === "turn/start") result = { turn: { id: String(++this.turns) } };
      this.packet({ id: request.id, result });
    });
  }
  packet(body: object) { this.stdout.write(JSON.stringify(body) + "\n"); }
  notify(method: string, params: object) { this.packet({ method, params: { threadId: this.threadId, ...params } }); }
  complete(id = String(this.turns), status = "completed") { this.notify("turn/completed", { turn: { id, status } }); }
  calls(method: string) { return this.requests.filter((msg) => msg.method === method).map((msg) => msg.params); }
}

export function setupCodex() {
  let peer: Peer;
  let session: Session;
  let done: Promise<void> | undefined;
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("PORT", "1024");
    mocks.history.length = mocks.handled.length = 0;
    mocks.card = { id: "card", permissionMode: "default" };
    peer = new Peer();
    vi.mocked(spawnCli).mockReturnValue(peer as unknown as CliProcess);
    session = {
      cardId: "card", spec: { cwd: "/tmp", backend: "codex", permissionMode: "default", copilot: false },
      inbox: new Inbox(), abort: new AbortController(), pending: [], toolIndex: new Map(), busy: true,
    } as unknown as Session;
  });
  afterEach(async () => {
    session.inbox.close();
    session.abort.abort();
    await done?.catch(() => {});
    done = undefined;
    vi.unstubAllEnvs();
  });
  return () => ({
    peer, session, mocks, guardedThreadOptions, assertThreadGuards,
    start(text = "do it") {
      session.inbox.push(text);
      done = driveCodex(session, "/bin/codex");
      // Failure cases inspect this promise after advancing the fake peer.
      void done.catch(() => {});
      return done;
    },
    async active() { await vi.waitFor(() => expect(session.codexTurn).toBeDefined()); },
    async result(count = 1) { await vi.waitFor(() => expect(mocks.handled.filter((msg) => msg.type === "result")).toHaveLength(count)); },
  });
}
