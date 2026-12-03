import { afterEach, describe, expect, it, vi } from "vitest";
import { appInput, appServerArgs, assertThreadGuards, guardedThreadOptions, turnOptions } from "./codex-app-config";
import type { Session } from "./runner-state";
import type { PermissionMode } from "./types";
import { hookCommand } from "./guards/answer";
import { getCard } from "./store";
import { CODEX_DEFAULT_MODEL } from "./new-thread";

vi.mock("./store", async (original) => ({ ...await original<typeof import("./store")>(), getCard: vi.fn() }));
vi.mock("./show-dir", () => ({ SHOW_DIR: "/show", sessionDirs: vi.fn() }));
vi.mock("./project-folders", () => ({ projectFolders: (path: string) => [path + "/extra"] }));
vi.mock("./worker-pane", () => ({ onWorker: () => process.env.WEFT_WORKER === "1" }));

function session(permissionMode: PermissionMode = "auto") {
  return { spec: { cwd: "/work", project: "/project", permissionMode, model: CODEX_DEFAULT_MODEL, effort: "high", readScope: ["/read"] } } as Session;
}

function hook(event: "PreToolUse" | "PostToolUse") {
  const key: string = event;
  return {
    key, eventName: event.charAt(0).toLowerCase() + event.slice(1), handlerType: "command",
    enabled: true, async: false, matcher: "*", source: "sessionFlags", command: hookCommand("codex", event),
    currentHash: "sha256:" + event, trustStatus: "trusted",
  };
}

function hooks() {
  return [hook("PreToolUse"), hook("PostToolUse")] as const;
}

function client(entries: readonly ReturnType<typeof hook>[] = hooks()) {
  return { request: vi.fn().mockResolvedValue({ data: [{ hooks: entries }] }) };
}

afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); });

describe("Codex app-server configuration", () => {
  it("starts a private stdio app-server with the guard and bridge config", () => {
    expect(appServerArgs(["--config", "mcp_servers.x.url=\"http://localhost\""])).toEqual([
      "app-server", "--listen", "stdio://", "--enable", "hooks", "--config", expect.stringContaining("hooks.PreToolUse="),
      "--config", expect.stringContaining("hooks.PostToolUse="), "--config", expect.stringContaining("shell_environment_policy.exclude="),
      "--config", "mcp_servers.x.url=\"http://localhost\"",
    ]);
  });

  it("trusts only Weft's exact command-line hooks on new or resumed threads", async () => {
    const entries = hooks();
    const other = { ...entries[0], key: "unrelated", command: "another command" };
    const rpc = client([other, ...entries]);
    const options = await guardedThreadOptions(rpc, session());
    expect(rpc.request).toHaveBeenCalledWith("hooks/list", { cwds: ["/work"] });
    expect(options.config["hooks.state"]).toEqual({
      PreToolUse: { trusted_hash: "sha256:PreToolUse" }, PostToolUse: { trusted_hash: "sha256:PostToolUse" },
    });
    await assertThreadGuards(rpc, "thread");
    expect(rpc.request).toHaveBeenCalledWith("hooks/list", { threadId: "thread" });
  });

  it.each([{ enabled: false }, { async: true }, { source: "user" }, { matcher: "other" }, { currentHash: "" }, { handlerType: "prompt" }])(
    "refuses to start if the CLI cannot install the expected hook (%j)", async (change) => {
      const entries = hooks();
      Object.assign(entries[0], change);
      await expect(guardedThreadOptions(client(entries), session())).rejects.toThrow("PreToolUse");
    },
  );

  it("refuses a thread with untrusted hooks before the first turn", async () => {
    const entries = hooks();
    entries[0].trustStatus = "managed";
    entries[1].trustStatus = "modified";
    await expect(assertThreadGuards(client(entries), "thread")).rejects.toThrow("did not trust");
  });

  it.each(["auto", "acceptEdits"] as const)("restores desktop %s policy on every turn", async (mode) => {
    vi.stubEnv("WEFT_WORKER", "0");
    const s = session(mode);
    expect(await guardedThreadOptions(client(), s)).toMatchObject({
      sandbox: "workspace-write", config: { "sandbox_workspace_write.network_access": true, "sandbox_workspace_write.writable_roots": ["/show", "/project/extra"] },
    });
    expect(turnOptions(s)).toMatchObject({
      sandboxPolicy: { type: "workspaceWrite", networkAccess: true, writableRoots: ["/show", "/project/extra"], excludeSlashTmp: false },
      approvalPolicy: mode === "auto" ? "on-request" : "never", approvalsReviewer: mode === "auto" ? "auto_review" : "user", effort: "high",
    });
  });

  it("keeps the worker network restricted and honors the card's real-time settings", async () => {
    vi.stubEnv("WEFT_WORKER", "1");
    const s = session();
    s.cardId = "card";
    vi.mocked(getCard).mockReturnValue({ permissionMode: "acceptEdits", model: "test-model", effort: "low" } as ReturnType<typeof getCard>);
    expect((await guardedThreadOptions(client(), s)).config).toHaveProperty(["sandbox_workspace_write.network_access"], false);
    expect(turnOptions(s)).toMatchObject({ model: "test-model", effort: "low", sandboxPolicy: { networkAccess: false } });
    vi.mocked(getCard).mockReturnValue({ permissionMode: "default" } as ReturnType<typeof getCard>);
    expect(turnOptions(s)).toMatchObject({ sandboxPolicy: { type: "readOnly", networkAccess: false }, model: undefined });
  });

  it("handles full access, absent project and inline image input", async () => {
    const s = session("bypassPermissions");
    expect(await guardedThreadOptions(client(), s)).toMatchObject({ sandbox: "danger-full-access" });
    expect(turnOptions(s).sandboxPolicy).toEqual({ type: "dangerFullAccess" });
    s.spec.permissionMode = "auto";
    delete s.spec.project;
    expect(turnOptions(s).sandboxPolicy.writableRoots).toEqual(["/show", "/work/extra"]);
    expect(appInput("look", [{ data: "abc", mediaType: "image/png" }])).toEqual([
      { type: "text", text: "look", text_elements: [] }, { type: "image", url: "data:image/png;base64,abc" },
    ]);
  });
});
