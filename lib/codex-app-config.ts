import type { CodexAppClient } from "./codex-app-client";
import type { CodexPrompt } from "./codex-input";
import { hookCommand } from "./guards/answer";
import { codexGuardArgs } from "./guards/codex";
import { GuardsUnavailable } from "./guards/turn";
import { CODEX_DEFAULT_MODEL } from "./new-thread";
import { projectFolders } from "./project-folders";
import type { Session } from "./runner-state";
import { SHOW_DIR, sessionDirs } from "./show-dir";
import { getCard } from "./store";
import { onWorker } from "./worker-pane";

export function appServerArgs(mcpArgs: string[]) {
  return ["app-server", "--listen", "stdio://", ...codexGuardArgs(), ...mcpArgs];
}

type Hook = {
  key: string; eventName: string; source: string; handlerType: string; command: string; matcher: string;
  async: boolean; enabled: boolean; currentHash: string; trustStatus: string;
};
const events = ["PreToolUse", "PostToolUse"] as const;
type Client = Pick<CodexAppClient, "request">;

// Resolve only Weft's two synchronous, catch-all, command-line hooks. Codex's
// hook registry owns the content hash and key, including platform-specific paths.
async function weftHooks(client: Client, params: object) {
  const { data } = await client.request<{ data: { hooks: Hook[] }[] }>("hooks/list", params);
  const hooks = data.flatMap((entry) => entry.hooks);
  return events.map((event) => {
    const name = event.charAt(0).toLowerCase() + event.slice(1);
    const hook = hooks.find((h) => h.source === "sessionFlags" && h.eventName === name && h.handlerType === "command"
      && h.enabled && !h.async && h.matcher === "*" && h.command === hookCommand("codex", event) && h.currentHash);
    if (!hook) throw new GuardsUnavailable(`Codex did not load Weft's ${event} hook`);
    return hook;
  });
}

export async function assertThreadGuards(client: Client, threadId: string) {
  const hooks = await weftHooks(client, { threadId });
  if (hooks.some((h) => h.trustStatus !== "trusted" && h.trustStatus !== "managed")) {
    throw new GuardsUnavailable("Codex did not trust Weft's hooks");
  }
}

function settingsFor(session: Session) {
  const { spec } = session;
  const card = session.cardId ? getCard(session.cardId) : undefined;
  const mode = card?.permissionMode ?? spec.permissionMode;
  const selected = card?.model ?? spec.model;
  return {
    cwd: spec.cwd, mode, model: selected === CODEX_DEFAULT_MODEL ? undefined : selected, effort: card?.effort ?? spec.effort,
    approvalPolicy: mode === "auto" ? "on-request" : "never", approvalsReviewer: mode === "auto" ? "auto_review" : "user",
  };
}

function writableRoots(session: Session) {
  sessionDirs(undefined); // Codex drops writable roots that do not exist.
  return [SHOW_DIR, ...projectFolders(session.spec.project ?? session.spec.cwd)];
}

function sandboxFor(mode: Session["spec"]["permissionMode"]) {
  if (mode === "bypassPermissions") return "danger-full-access";
  return mode === "auto" || mode === "acceptEdits" ? "workspace-write" : "read-only";
}

export async function guardedThreadOptions(client: Client, session: Session) {
  const { cwd, mode, model, approvalPolicy, approvalsReviewer } = settingsFor(session);
  const hooks = await weftHooks(client, { cwds: [cwd] });
  const sandbox = sandboxFor(mode);
  return {
    cwd, model, approvalPolicy, approvalsReviewer, sandbox,
    config: {
      "hooks.state": Object.fromEntries(hooks.map((h) => [h.key, { trusted_hash: h.currentHash }])),
      ...(sandbox === "workspace-write" && {
        "sandbox_workspace_write.network_access": !onWorker(),
        "sandbox_workspace_write.writable_roots": writableRoots(session),
      }),
    },
  };
}

export function turnOptions(session: Session) {
  const { cwd, mode, model, effort, approvalPolicy, approvalsReviewer } = settingsFor(session);
  const sandbox = sandboxFor(mode);
  let sandboxPolicy;
  if (sandbox === "workspace-write") {
    sandboxPolicy = { type: "workspaceWrite", networkAccess: !onWorker(), writableRoots: writableRoots(session), excludeTmpdirEnvVar: false, excludeSlashTmp: false };
  } else {
    sandboxPolicy = sandbox === "read-only" ? { type: "readOnly", networkAccess: false } : { type: "dangerFullAccess" };
  }
  return { cwd, model, effort, approvalPolicy, approvalsReviewer, sandboxPolicy };
}

export function appInput(text: string, images: CodexPrompt["images"]) {
  return [
    { type: "text", text, text_elements: [] },
    ...images.map(({ mediaType, data }) => ({ type: "image", url: `data:${mediaType};base64,${data}` })),
  ];
}

export const CODEX_APP_CONFIG_CODE = [guardedThreadOptions, assertThreadGuards, weftHooks, sandboxFor, writableRoots, settingsFor, turnOptions, appInput, appServerArgs, codexGuardArgs];
