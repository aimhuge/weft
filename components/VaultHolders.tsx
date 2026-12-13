"use client";

// Who has it (docs/architecture/teams-vault.md, "Who has it"): the computers holding a shared vault's key, whose each
// is, when and by which computer it was sent, and where it stands (Has it, Sent, not accepted yet, Asked to join,
// Removed). The 🔐 drawer opens it from the count on the vault's status line; Settings → Secrets shows it on the vault,
// with Send to… beside it. Read from Electron main (lib/use-vault-holders.ts); names and states, never a key.
import { useState } from "react";
import { useVaultHolders } from "@/lib/use-vault-holders";
import { computerName, HOLDER_STATE, holderDetail, holdersText, sortHolders, type HolderState, type VaultHolder } from "@/lib/vault-holders";
import { vaultBridge, type VaultBridge, type VaultSummary } from "@/lib/vault-view";
import Modal from "./Modal";
import { SendDialog } from "./VaultSendPicker";

const TONE: Record<HolderState, string> = {
  has: "bg-ok-soft text-ok",
  sent: "bg-warn-soft text-warn",
  asked: "bg-accent-soft text-accent",
  removed: "bg-sunken text-faint",
};

export function HoldersList({ holders }: { holders: VaultHolder[] | null }) {
  if (holders === null) return <p className="text-[12px] text-muted">Checking who has it…</p>;
  if (!holders.length) return <p className="text-[12px] text-muted">No computer holds this vault&apos;s key yet.</p>;
  return (
    <ul className="flex flex-col gap-1" aria-label="Computers with this vault">
      {sortHolders(holders).map((h) => (
        <li key={`${h.id}:${h.state}`} className={`flex items-start gap-2 rounded-md border border-line px-2.5 py-1.5 ${h.state === "removed" ? "opacity-70" : ""}`}>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] text-ink" title={h.name}>
              {computerName(h.name)}
            </span>
            <span className="block truncate text-[11px] text-muted">{holderDetail(h)}</span>
          </span>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${TONE[h.state]}`}>{HOLDER_STATE[h.state]}</span>
        </li>
      ))}
    </ul>
  );
}

// The drawer's list, opened from the status line's count: who has it, and Send to… right there.
export function HoldersDialog({
  vault,
  holders,
  bridge,
  notify,
  onSent,
  onClose,
}: {
  vault: VaultSummary;
  holders: VaultHolder[] | null;
  bridge: VaultBridge | null;
  notify: (err: unknown) => void;
  onSent: () => void;
  onClose: () => void;
}) {
  const [sending, setSending] = useState(false);
  const shared = vault.shared;
  if (sending && shared && bridge?.sendTo) {
    const done = () => {
      setSending(false);
      onSent();
    };
    return <SendDialog label={vault.label} orgId={shared.org.id} vaultId={shared.vaultId} bridge={bridge} notify={notify} onClose={done} />;
  }
  return (
    <Modal title={`Who has ${vault.label}`} onClose={onClose} className="w-full max-w-[440px]">
      <div className="space-y-2 px-5 py-4">
        {holders?.length ? <p className="text-[12px] text-muted">{holdersText(holders) || "Nobody has opened it yet"}</p> : null}
        <HoldersList holders={holders} />
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
        <button type="button" onClick={onClose} className="rounded-md px-3 py-1 text-[12px] text-muted hover:bg-sunken hover:text-ink">
          Close
        </button>
        {shared && bridge?.sendTo ? (
          <button type="button" onClick={() => setSending(true)} className="rounded-md bg-accent px-3 py-1 text-[12px] font-medium text-on-accent">
            Send to…
          </button>
        ) : null}
      </div>
    </Modal>
  );
}

// The 🔐 drawer's status line for a shared vault someone holds: "Shared with AimHuge · 2 computers have it · 1 waiting",
// whose count opens the list (components/VaultStatusLine.tsx hands it over once holders are known).
export function HoldersLine({ vault, holders, onSent, notify }: { vault: VaultSummary; holders: VaultHolder[]; onSent: () => void; notify: (err: unknown) => void }) {
  const [listing, setListing] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setListing(true)}
        title="Who has this vault, and Send to…"
        className="flex w-full items-center gap-1 px-1.5 pt-0.5 text-left text-[10.5px] leading-snug text-faint hover:text-ink"
      >
        <span className="min-w-0 truncate">Shared with {vault.shared?.org.name || "a workspace"} ·</span>
        <span className="shrink-0 font-medium underline decoration-current/40 underline-offset-2">{holdersText(holders)}</span>
      </button>
      {listing ? <HoldersDialog vault={vault} holders={holders} bridge={vaultBridge()} notify={notify} onSent={onSent} onClose={() => setListing(false)} /> : null}
    </>
  );
}

// Settings → Secrets' row on an open shared vault: who has it, and Send to… right there. The list reads again after a send.
export function WhoHasIt({ vault, bridge, notify }: { vault: VaultSummary; bridge: VaultBridge | null; notify: (err: unknown) => void }) {
  const { holders, reload } = useVaultHolders(bridge, vault.shared?.vaultId);
  const [sending, setSending] = useState(false);
  const shared = vault.shared;
  if (!shared) return null;
  const count = holders?.length ? holdersText(holders) : "";
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2.5">
      <span className="w-24 shrink-0 text-[12px] text-muted">Who has it</span>
      <span className="min-w-0 flex-1 truncate text-[12px] text-muted">{count}</span>
      {bridge?.sendTo ? (
        <button type="button" onClick={() => setSending(true)} className="rounded-md border border-line-strong px-2.5 py-1 text-[12px] text-ink hover:bg-sunken">
          Send to…
        </button>
      ) : null}
      {bridge?.holders ? (
        <div className="basis-full">
          <HoldersList holders={holders} />
        </div>
      ) : null}
      {sending && bridge ? (
        <SendDialog
          label={vault.label}
          orgId={shared.org.id}
          vaultId={shared.vaultId}
          bridge={bridge}
          notify={notify}
          onClose={() => {
            setSending(false);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}
