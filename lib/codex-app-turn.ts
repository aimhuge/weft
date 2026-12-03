import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { messageContent } from "./attachments";
import type { CodexAppClient } from "./codex-app-client";
import { appInput, turnOptions } from "./codex-app-config";
import { codexAppEvents } from "./codex-app-events";
import { codexInput } from "./codex-input";
import type { Session } from "./runner-state";

type Params = Record<string, unknown>;
type Event = [method: string, params: Params];

export class CodexAppTurn {
  private readonly finished = Promise.withResolvers<Error | undefined>();
  private queued: Event[] = [];
  private dispatch?: (method: string, params: Params) => Promise<void>;
  private chain = Promise.resolve();

  constructor(private readonly session: Session, private readonly threadId: string) {}

  // A fast turn can notify before turn/start answers with its id. Buffer only this thread's
  // events, then deliver them in wire order, including asynchronous transcript writes.
  notify(method: string, params: Params) {
    if (params.threadId !== this.threadId) return;
    const send = this.dispatch;
    if (!send) {
      this.queued.push([method, params]);
      return;
    }
    // Leave a failed chain rejected so later packets cannot mutate a card whose transcript failed.
    this.chain = this.chain.then(() => send(method, params));
    void this.chain.catch((err: unknown) => this.finished.resolve(err instanceof Error ? err : new Error(String(err))));
  }

  disconnect(error: Error) {
    void this.chain.then(() => this.finished.resolve(error), () => {}); // A write failure already settled the turn.
  }

  async run(client: CodexAppClient, input: ReturnType<typeof appInput>) {
    const { session, threadId } = this;
    const { turn } = await client.request<{ turn?: { id: string } }>("turn/start", { threadId, ...turnOptions(session), input });
    if (!turn?.id) throw new Error("Codex returned no turn ID.");
    const turnId = turn.id;
    const events = codexAppEvents(session, threadId, turnId);
    session.codexTurn = {
      interrupt: async () => {
        await client.request("turn/interrupt", { threadId, turnId });
        const error = await this.finished.promise;
        if (error) throw error;
      },
      steer: async (text) => {
        const message: SDKUserMessage = { type: "user", message: { role: "user", content: messageContent(text) }, parent_tool_use_id: null };
        const steer = codexInput(message);
        await client.request("turn/steer", { threadId, expectedTurnId: turnId, input: appInput(steer.text, steer.images) });
      },
    };
    this.dispatch = async (method, params) => {
      if (session.abort.signal.aborted) return;
      if (method === "turn/completed" && (params.turn as { id?: string } | undefined)?.id === turnId) session.codexTurn = undefined;
      if (await events(method, params)) this.finished.resolve(undefined);
    };
    for (const [method, params] of this.queued) this.notify(method, params);
    this.queued = [];
    const error = await this.finished.promise;
    if (error) throw error;
  }
}
