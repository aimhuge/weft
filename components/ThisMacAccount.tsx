"use client";

import { useEffect, useState } from "react";
import { accountText, type AccountStatus } from "@/lib/vault-shared";
import { vaultBridge } from "@/lib/vault-view";

// Settings → Devices: how your vaults reach this Mac and your other Macs (docs/architecture/teams-vault.md, "Your own
// Macs"). Through iCloud Keychain they open by themselves; without it, Confirm by email and a Mac that has them sends
// them here on its own.
export function ThisMacAccount() {
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bridge = vaultBridge();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!bridge?.accountStatus) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await bridge?.accountStatus?.();
        if (current && next) setStatus(next);
      } catch {
        // Keep the last known status while offline.
      } finally {
        if (current) timer = setTimeout(() => void refresh(), 30_000);
      }
    }
    void refresh();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [bridge, revision]);
  if (!status || status.keychain === "signed-out") return null;
  const offer = (status.keychain !== "ready" || status.confirm !== undefined) && status.confirm?.state !== "confirmed" && status.confirm?.state !== "ready" && typeof bridge?.confirmMac === "function";
  const send = async () => {
    if (!bridge?.confirmMac) return;
    setBusy(true);
    setError(null);
    try {
      await bridge.confirmMac();
      setRevision((previous) => previous + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-muted">
      <span className="min-w-0 flex-1">🔐 {accountText(status)}</span>
      {offer ? (
        <button type="button" disabled={busy} onClick={() => void send()} className="rounded-md border border-line-strong px-2.5 py-1 text-[12px] text-ink hover:bg-sunken disabled:opacity-50">
          {busy ? "Sending…" : status.confirm?.state === "sent" ? "Send again" : "Confirm by email"}
        </button>
      ) : null}
      {error ? <span className="basis-full text-danger">{error}</span> : null}
    </div>
  );
}
