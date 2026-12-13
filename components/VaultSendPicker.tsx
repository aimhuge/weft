"use client";

import { useEffect, useState } from "react";
import { sentText, type VaultSendTarget } from "@/lib/vault-shared";
import { formatFingerprint } from "@/lib/team-devices-view";
import { deviceBridge, type VaultBridge, type VaultSummary } from "@/lib/vault-view";
import Modal from "./Modal";

// Send to… (docs/architecture/teams-vault.md, "Sending a vault to another Mac"): the Macs a vault can go to, each with
// its fingerprint, so the sender compares it here instead of the receiver reading it out. Your own Macs come first and
// start ticked; a teammate's Mac (an admin's list only) starts unticked.

// The Macs the vault (or, before it's shared, the workspace) can go to, and which are ticked.
export function useSendTargets(bridge: VaultBridge | null, orgId: string, vaultId: string | null) {
  const [targets, setTargets] = useState<VaultSendTarget[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // Keyed on the bridge itself, not a bound copy of sendTargets: a fresh bind each render re-ran this on every tick,
  // re-fetched, and reset the picks to your own Macs, so a teammate's box ticked and then unticked itself.
  useEffect(() => {
    if (!bridge?.sendTargets || !orgId) return;
    let live = true;
    bridge.sendTargets(orgId, vaultId).then(
      (found) => {
        if (!live) return;
        setTargets(found);
        setPicked(new Set(found.filter((t) => t.mine).map((t) => t.id)));
      },
      () => live && setTargets([]),
    );
    return () => {
      live = false;
    };
  }, [bridge, orgId, vaultId]);
  const toggle = (id: string) =>
    setPicked((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return { targets, picked, toggle };
}

// Share…'s part of Send to…: the picker for the workspace picked in the dialog, and the send once the vault exists.
// It only asks the server while the dialog is open.
export function useShareSend(bridge: VaultBridge | null, orgId: string, open: boolean) {
  const sendTo = bridge?.sendTo?.bind(bridge);
  const { targets, picked, toggle } = useSendTargets(bridge, sendTo && open ? orgId : "", null);
  const picker = sendTo ? <SendPicker targets={targets} picked={picked} onToggle={toggle} /> : null;
  // Sends to the picked Macs and toasts who got it; nothing when none was picked or Touch ID was cancelled.
  const sendAfter = async (vaultId: string, to: string, notify: (err: unknown) => void) => {
    const text = sendTo && picked.size ? sentText(await sendTo(vaultId, to, [...picked])) : null;
    if (text) notify(new Error(text));
  };
  return { picker, sendAfter };
}

export function SendPicker({ targets, picked, onToggle }: { targets: VaultSendTarget[] | null; picked: Set<string>; onToggle: (id: string) => void }) {
  if (targets === null) return <p className="text-[12px] text-muted">Looking for your other computers…</p>;
  if (!targets.length) return <p className="text-[12px] text-muted">No other computer to send to yet. Sign in to Weft on it, then open this again.</p>;
  return (
    <fieldset className="space-y-1">
      <legend className="pb-1 text-[12px] text-muted">Send to</legend>
      {targets.map((t) => (
        <label key={t.id} className="flex items-start gap-2 rounded-md border border-line px-2.5 py-1.5 hover:bg-sunken">
          <input type="checkbox" checked={picked.has(t.id)} onChange={() => onToggle(t.id)} className="mt-1" />
          <span className="min-w-0 flex-1">
            <span className="block text-[12.5px] text-ink">
              {t.name}
              <span className="text-muted"> · {t.mine ? "yours" : t.person}</span>
            </span>
            <code className="block font-mono text-[10px] break-all text-muted" title="Compare with Settings → Devices on that computer">
              {t.fingerprint}
            </code>
          </span>
        </label>
      ))}
      <p className="text-[11px] text-faint">Check the fingerprint against Settings → Devices on that computer. It accepts there.</p>
    </fieldset>
  );
}

// Send to… on a shared vault: the picker in a dialog, one Touch ID in main, a toast with who got it.
export function SendOffer({ vault, bridge, notify }: { vault: VaultSummary; bridge: VaultBridge | null; notify: (err: unknown) => void }) {
  const [open, setOpen] = useState(false);
  const shared = vault.shared;
  if (!shared || !bridge?.sendTo || !bridge.sendTargets) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="rounded-md border border-line-strong px-2.5 py-1 text-[12px] text-ink hover:bg-sunken">
        Send to…
      </button>
      {open ? <SendDialog label={vault.label} orgId={shared.org.id} vaultId={shared.vaultId} bridge={bridge} notify={notify} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function SendDialog({ label, orgId, vaultId, bridge, notify, onClose }: { label: string; orgId: string; vaultId: string; bridge: VaultBridge; notify: (err: unknown) => void; onClose: () => void }) {
  const { targets, picked, toggle } = useSendTargets(bridge, orgId, vaultId);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const text = bridge.sendTo ? sentText(await bridge.sendTo(vaultId, orgId, [...picked])) : null;
      if (text) notify(new Error(text));
      onClose();
    } catch (err) {
      notify(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal title={`Send ${label}`} onClose={onClose} className="w-full max-w-[440px]">
      <div className="space-y-3 px-5 py-4 text-[12.5px] leading-relaxed text-ink">
        <p>The computers you pick get every key in this vault, production too, after your Touch ID.</p>
        <SendPicker targets={targets} picked={picked} onToggle={toggle} />
      </div>
      <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
        <button type="button" onClick={onClose} className="rounded-md px-3 py-1 text-[12px] text-muted hover:bg-sunken hover:text-ink">
          Cancel
        </button>
        <button type="button" onClick={() => void send()} disabled={busy || !picked.size} className="rounded-md bg-accent px-3 py-1 text-[12px] font-medium text-on-accent disabled:opacity-50">
          {busy ? "Sending…" : picked.size > 1 ? `Send to ${picked.size} computers` : "Send"}
        </button>
      </div>
    </Modal>
  );
}

// Settings → Devices: this Mac's own fingerprint, the one a sender's Send to… shows for it.
export function ThisMacFingerprint() {
  const [print, setPrint] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    deviceBridge()
      ?.fingerprint?.()
      .then((raw) => live && setPrint(formatFingerprint(raw)))
      .catch(() => null);
    return () => {
      live = false;
    };
  }, []);
  if (!print) return null;
  return (
    <p className="mt-3 text-[12px] text-muted">
      This computer&apos;s vault fingerprint: <code className="font-mono text-[11px] text-ink select-all">{print}</code>
      <span className="block text-[11px] text-faint">A computer sending you a vault sees this beside its name. They should match.</span>
    </p>
  );
}
