import { AcpClient } from "./acp-client";
import { CLI_CLOSE_GRACE_MS } from "./cli-turn";
import type { CliProcess } from "./cli-process";

// In Auto review, Codex makes approval decisions internally. A request reaching
// the stdio client has no reviewer here. Reply explicitly so the turn can proceed.
function answerServer(method: string) {
  switch (method) {
    case "item/commandExecution/requestApproval":
    case "item/fileChange/requestApproval": return { decision: "decline" };
    case "execCommandApproval":
    case "applyPatchApproval": return { decision: "abort" };
    case "item/permissions/requestApproval": return { permissions: {}, scope: "turn" };
    case "mcpServer/elicitation/request": return { action: "decline", content: null, _meta: null };
    case "item/tool/requestUserInput": return { answers: {} };
    default: throw new Error(`Weft does not implement ${method}.`);
  }
}

// RPCs acknowledge startup/control, while the actual turn runs until turn/completed.
export const CODEX_RPC_TIMEOUT_MS = 120_000;

export class CodexAppClient {
  private readonly rpc: AcpClient;
  private ended = false;
  private exitTimer?: ReturnType<typeof setTimeout>;
  private disconnected!: (error: Error) => void;
  readonly closed = new Promise<Error>((resolve) => { this.disconnected = resolve; });

  constructor(private readonly proc: CliProcess, onNotification: (method: string, params: Record<string, unknown>) => void) {
    this.rpc = new AcpClient(
      (line) => { proc.stdin.write(line); },
      (method) => Promise.resolve(answerServer(method)),
      (method, params) => onNotification(method, (params ?? {}) as Record<string, unknown>),
    );
    const fail = (error: Error) => this.close(error);
    proc.once("error", fail);
    proc.stdin.on("error", fail);
    const reason = () => proc.stderrTail() || "Codex app-server disconnected.";
    proc.once("exit", () => {
      if (!this.ended) this.exitTimer = setTimeout(() => fail(new Error(reason())), CLI_CLOSE_GRACE_MS).unref();
    });
    // Drain the final packets before reporting a disconnect. Child exit alone can
    // arrive ahead of its turn/completed notification on stdout.
    void this.rpc.listen(proc.stdout, reason).then(() => fail(new Error(reason())), fail);
  }

  async initialize() {
    await this.request("initialize", {
      clientInfo: { name: "weft", title: "Weft", version: process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0" },
      capabilities: { experimentalApi: true },
    });
    this.rpc.notify("initialized", null);
  }

  async request<T>(method: string, params: object): Promise<T> {
    const timer = setTimeout(() => this.close(new Error(`Codex app-server timed out acknowledging ${method}.`)), CODEX_RPC_TIMEOUT_MS).unref();
    try {
      return await this.rpc.request<T>(method, params);
    } finally {
      clearTimeout(timer);
    }
  }

  /** A request the thread doesn't wait on (model/list): a slow answer is dropped after timeoutMs, and the connection stays up. */
  aside<T>(method: string, params: object, timeoutMs = 15_000): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Codex app-server took too long to answer ${method}.`)), timeoutMs);
      timer.unref();
    });
    return Promise.race([this.rpc.request<T>(method, params), late]).finally(() => clearTimeout(timer));
  }

  close(error = new Error("Codex app-server connection closed.")) {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.exitTimer);
    this.rpc.close(error);
    this.disconnected(error);
    this.proc.stdin.end();
    this.proc.end();
  }
}
