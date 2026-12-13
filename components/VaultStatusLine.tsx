"use client";

import { useState } from "react";
import { openSecretsSettings } from "@/lib/secrets-settings";
import { useVaultHolders } from "@/lib/use-vault-holders";
import { pushedText, vaultStatus, type VaultStatus } from "@/lib/vault-status";
import { vaultBridge, type VaultSummary } from "@/lib/vault-view";
import { HoldersLine } from "./VaultHolders";
import { SendDialog } from "./VaultSendPicker";

// What the line's action does in place, instead of opening Settings: Push (this Mac's values the team has none for)
// or Accept (another Mac sent this vault here). Each is one Touch ID in main; the drawer reloads on the change event.
type InPlace = {
  run: () => Promise<string | null>;
  title: string;
  busy: string;
};

function inPlace(vault: VaultSummary, status: VaultStatus): InPlace | null {
  const bridge = vaultBridge();
  const pushLocal = bridge?.pushLocal?.bind(bridge);
  const join = bridge?.join?.bind(bridge);
  const sent = vault.join;
  if (status.accept && sent && join) {
    return {
      run: async () => (await join(vault.folder, sent), null),
      title: "Open the vault that was sent to this Mac (Touch ID)",
      busy: "Opening…",
    };
  }
  if (status.push && pushLocal) {
    return {
      run: async () => pushedText(await pushLocal(vault.folder)),
      title:
        "Share the values only this Mac has with your team (Touch ID names them first)",
      busy: "Pushing…",
    };
  }
  return null;
}

// Push or Accept, run in place: busy while it runs, its words or its error as a toast.
async function runInPlace(action: InPlace, setBusy: (busy: boolean) => void, notify: (err: unknown) => void) {
  setBusy(true);
  try {
    const text = await action.run();
    if (text) notify(new Error(text));
  } catch (err) {
    notify(err);
  } finally {
    setBusy(false);
  }
}

// Send to… opened in place: a shared vault some Mac can newly get, on a shell that can send.
function sendInPlace(vault: VaultSummary, status: VaultStatus) {
  const bridge = vaultBridge();
  return status.send && vault.shared && bridge?.sendTo ? { bridge, shared: vault.shared } : null;
}

// The 🔐 drawer's one line under a vault's name: where it stands with the team, and its next step, which opens
// Settings → Secrets on this vault (lib/vault-status.ts), or runs in place for Push and Accept, and opens Send to… in
// place when a Mac you or a teammate just signed in to can get the vault.
export function VaultStatusLine({
  vault,
  notify = () => undefined,
}: {
  vault: VaultSummary;
  notify?: (err: unknown) => void;
}) {
  const { holders, reload } = useVaultHolders(vaultBridge(), vault.shared?.vaultId);
  const status = vaultStatus(vault);
  if (!status) return null;
  // The plain shared line names who has it, and opens the list: "Shared with AimHuge · 2 computers have it · 1 waiting".
  if (status.shared && vault.shared && holders?.length) return <HoldersLine vault={vault} holders={holders} onSent={reload} notify={notify} />;
  return <ActionLine vault={vault} status={status} notify={notify} />;
}

// The line with its next step: Push or Accept in place, Send to… in place, or Settings → Secrets on the vault.
function ActionLine({ vault, status, notify }: { vault: VaultSummary; status: VaultStatus; notify: (err: unknown) => void }) {
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const action = inPlace(vault, status);
  const send = sendInPlace(vault, status);
  const onClick = () => {
    if (send) setSending(true);
    else if (!action) openSecretsSettings(vault.id);
    else void runInPlace(action, setBusy, notify);
  };
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={onClick}
        title={action?.title ?? "Open Settings → Secrets on this vault"}
        className={`flex w-full items-center gap-1 px-1.5 pt-0.5 text-left text-[10.5px] leading-snug ${status.tone === "accent" ? "text-accent" : "text-faint"} hover:text-ink disabled:opacity-60`}
      >
        <span className="min-w-0 truncate">{status.text}</span>
        {status.action && (!status.push || action) ? (
          <span className="shrink-0 font-medium underline decoration-current/40 underline-offset-2">
            {busy ? action?.busy : status.action}
          </span>
        ) : null}
      </button>
      {sending && send ? (
        <SendDialog
          label={vault.label}
          orgId={send.shared.org.id}
          vaultId={send.shared.vaultId}
          bridge={send.bridge}
          notify={notify}
          onClose={() => setSending(false)}
        />
      ) : null}
    </>
  );
}
