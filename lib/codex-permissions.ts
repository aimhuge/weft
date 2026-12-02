import type { PermissionMode } from "./types";

export function permissionArgs(mode: PermissionMode) {
  switch (mode) {
    case "bypassPermissions": return ["--sandbox", "danger-full-access", "--dangerously-bypass-approvals-and-sandbox"];
    case "auto": return ["--approve-for-me"];
    case "acceptEdits": return ["--sandbox", "workspace-write", "--config", 'approval_policy="never"'];
    default: return ["--sandbox", "read-only", "--config", 'approval_policy="never"'];
  }
}

// Resume accepts config overrides and the bypass flag, but not the dedicated Auto flag.
export function resumePermissionArgs(mode: PermissionMode): string[] {
  if (mode === "bypassPermissions") return ["--dangerously-bypass-approvals-and-sandbox"];
  if (mode === "auto") return ["--config", 'approval_policy="on-request"', "--config", 'approvals_reviewer="auto_review"'];
  return ["--config", 'approval_policy="never"'];
}

export function networkArgs(mode: PermissionMode, worker: boolean): string[] {
  return !worker && (mode === "acceptEdits" || mode === "auto")
    ? ["--config", "sandbox_workspace_write.network_access=true"]
    : [];
}
