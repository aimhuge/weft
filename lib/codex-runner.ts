import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { CLI_ADAPTER_CODE, driveAdapter, type CliAdapter } from "./cli-adapter";
import { CLI_MESSAGES_CODE, keepSessionId, stderrLogger } from "./cli-messages";
import { spawnCli } from "./cli-process";
import { CodexAppClient } from "./codex-app-client";
import { refreshCodexModels } from "./codex-models";
import { appInput, appServerArgs, assertThreadGuards, CODEX_APP_CONFIG_CODE, guardedThreadOptions } from "./codex-app-config";
import { CODEX_APP_EVENT_CODE } from "./codex-app-events";
import { CodexAppTurn } from "./codex-app-turn";
import { codexInput, CODEX_INPUT_CODE } from "./codex-input";
import { CODEX_PROMPT_CODE, promptFor } from "./codex-runner-prompt";
import { withConnectorEnv } from "./connector-env";
import { codexBridgePort } from "./codex-bridge-port";
import { cliEnv } from "./env";
import { openGuards } from "./guards/turn";
import { BRIDGE_TOKEN_ENV, codexMcpArgs, openBridge } from "./mcp-bridge";
import type { Session } from "./runner-state";
import { safeUpdate } from "./runner-state";
import { weftMcpServers } from "./weft-mcp";

type Connection = ReturnType<typeof connect>;
type State = { connection?: Connection; threadId?: string; turn?: CodexAppTurn; active: boolean };

function connect(session: Session, executable: string, state: State) {
  const signal = session.abort.signal;
  const enabled = () => state.active && !signal.aborted;
  const port = codexBridgePort();
  const guards = openGuards(session, "codex", port, enabled);
  let bridge: ReturnType<typeof openBridge> | undefined;
  try {
    const cardId = () => enabled() ? session.cardId ?? undefined : undefined;
    const servers = () => weftMcpServers(session.spec, cardId);
    const env = withConnectorEnv(cliEnv(), cardId) as NodeJS.ProcessEnv;
    delete env.CLAUDE_CODE_ENTRYPOINT;
    const mcp = port ? codexMcpArgs(`http://127.0.0.1:${port}`, Object.keys(servers())) : [];
    if (port) {
      bridge = openBridge(() => enabled() ? servers() : {});
      env[BRIDGE_TOKEN_ENV] = bridge.token;
    }
    const proc = spawnCli({ command: executable, args: appServerArgs(mcp), cwd: session.spec.cwd, env: { ...env, ...guards.env }, signal },
      stderrLogger(session));
    session.process = proc;
    const client = new CodexAppClient(proc, (method, params) => state.turn?.notify(method, params));
    const abort = () => client.close();
    signal.addEventListener("abort", abort, { once: true });
    void client.closed.then((error) => {
      state.turn?.disconnect(error);
      session.inbox.close(); // Wake an idle adapter if its server dies between turns.
    });
    return {
      client,
      close() {
        signal.removeEventListener("abort", abort);
        guards.close();
        bridge?.close();
        client.close();
      },
    };
  } catch (error) {
    guards.close();
    bridge?.close();
    throw error;
  }
}

async function openThread(session: Session, client: CodexAppClient) {
  await client.initialize();
  const options = await guardedThreadOptions(client, session);
  const saved = session.sessionId ?? session.spec.sessionId;
  let recovering = false;
  type Opened = { thread?: { id: string } };
  let opened: Opened | undefined;
  if (saved) {
    try {
      opened = await client.request<Opened>(session.spec.forkSession ? "thread/fork" : "thread/resume", { ...options, threadId: saved });
    } catch (err) {
      if (session.abort.signal.aborted || !(err instanceof Error) || !/no rollout found for thread id|no saved session found with id|thread [a-f0-9-]{36} not found/i.test(err.message)) throw err;
      session.sessionId = session.spec.sessionId = undefined;
      if (session.cardId) safeUpdate(session.cardId, { sessionId: undefined, forkedFrom: undefined, lastLine: "Saved session unavailable, recovering from this card…" });
      recovering = true;
    }
  }
  opened ??= await client.request<Opened>("thread/start", options);
  const threadId = opened.thread?.id;
  if (!threadId) throw new Error("Codex returned no thread ID.");
  await assertThreadGuards(client, threadId);
  return { threadId, recovering };
}

async function runTurn(session: Session, executable: string, state: State, message: SDKUserMessage) {
  state.active = true;
  try {
    state.connection ??= connect(session, executable, state);
    const { client } = state.connection;
    const { text, images } = codexInput(message);
    let recovering = false;
    if (!state.threadId) {
      const opened = await openThread(session, client);
      state.threadId = opened.threadId;
      recovering = opened.recovering;
      // Codex's own model list, so a model released after this build shows in the menus (lib/codex-models.ts).
      void refreshCodexModels(client);
    }
    // Assemble the first prompt before recording the id so it includes this project's instructions.
    const input = appInput(promptFor(session, text, recovering), images);
    keepSessionId(session, state.threadId);
    if (session.cardId) safeUpdate(session.cardId, { warm: true });
    state.turn = new CodexAppTurn(session, state.threadId);
    await state.turn.run(client, input);
  } catch (err) {
    if (!session.abort.signal.aborted) throw err;
  } finally {
    state.active = false;
    state.turn = undefined;
    session.codexTurn = undefined;
  }
}

export function codexAdapter(executable: string): CliAdapter<State> {
  return {
    name: "Codex",
    start: () => Promise.resolve({ active: false }),
    runTurn: (session, message, state) => runTurn(session, executable, state, message),
    close: (_session, state) => state.connection?.close(),
  };
}

export function driveCodex(session: Session, executable: string) {
  return driveAdapter(session, codexAdapter(executable));
}

export const CODEX_CODE = [
  driveCodex, codexAdapter, runTurn, connect, openThread, CodexAppClient, CodexAppTurn,
  ...CODEX_APP_CONFIG_CODE, ...CODEX_APP_EVENT_CODE, ...CODEX_INPUT_CODE, ...CODEX_PROMPT_CODE, ...CLI_MESSAGES_CODE, ...CLI_ADAPTER_CODE,
];
