"use client";

import { useState } from "react";
import { arrivalText, defaultFolder, SETUP_STEPS, setUpArrival, setupText, type SetupStep, type VaultArrival } from "@/lib/vault-arrival";
import { arrivalDeps } from "@/lib/vault-arrival-client";
import type { VaultBridge } from "@/lib/vault-view";
import Modal from "./Modal";

// The top of the 🔐 drawer: a vault another computer sent here for a repo with no project on this board, one line each,
// "fotoflo/groovenfill was sent to this computer by MacBook-Air-3 · Set it up". Set it up opens a small dialog: the
// folder to clone into, whether Weft writes .env.local, then each step ticked as it runs (lib/vault-arrival.ts).
export default function VaultArrivals({
  arrivals,
  bridge,
  notify,
  reload,
}: {
  arrivals: VaultArrival[] | undefined;
  bridge: VaultBridge | null;
  notify: (err: unknown) => void;
  reload: () => Promise<void>;
}) {
  const [open, setOpen] = useState<VaultArrival | null>(null);
  // Accept needs a shell with join; an older one shows nothing.
  if (!arrivals?.length || !arrivalDeps(bridge, () => undefined)) return null;
  return (
    <div className="mx-2 mb-1 mt-1 flex flex-col gap-1">
      {arrivals.map((a) => (
        <p key={a.vaultId} className="rounded-md border border-accent/40 bg-accent/5 px-2 py-1.5 text-[11.5px] leading-snug text-ink">
          📥 {arrivalText(a)} ·{" "}
          <button onClick={() => setOpen(a)} className="font-medium text-accent hover:underline">
            Set it up
          </button>
        </p>
      ))}
      {open && <SetupDialog arrival={open} bridge={bridge} notify={notify} onClose={() => setOpen(null)} reload={reload} />}
    </div>
  );
}

const STEP_ORDER: SetupStep[] = ["clone", "accept", "env", "welcome", "done"];

function SetupDialog({ arrival, bridge, notify, onClose, reload }: { arrival: VaultArrival; bridge: VaultBridge | null; notify: (err: unknown) => void; onClose: () => void; reload: () => Promise<void> }) {
  const canWrite = Boolean(bridge && "writeBack" in bridge);
  const [folder, setFolder] = useState(defaultFolder(arrival.repo));
  const [writeEnv, setWriteEnv] = useState(canWrite);
  const [step, setStep] = useState<SetupStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = step !== null && step !== "done" && !error;

  const start = async () => {
    const deps = arrivalDeps(bridge, setStep);
    if (!deps) return;
    setError(null);
    try {
      const result = await setUpArrival(arrival, { folder, writeEnv }, deps);
      notify(setupText(arrival.repo, result));
      await reload();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <Modal title={`📥 Set up ${arrival.repo}`} onClose={running ? () => undefined : onClose} placement="top" className="w-full max-w-[420px]">
      <div className="flex flex-col gap-2.5 px-4 pb-4 pt-1 text-[12.5px]">
        <p className="text-muted">{arrivalText(arrival)}. Weft clones it with your GitHub sign-in, adds it to your board and brings in its secrets.</p>
        <label className="flex flex-col gap-1">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-faint">Folder</span>
          <input value={folder} onChange={(e) => setFolder(e.target.value)} disabled={running} className="rounded-md border border-line-strong bg-canvas px-2 py-1.5 font-mono text-[12px] text-ink outline-none focus:border-accent" />
        </label>
        {canWrite && (
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={writeEnv} onChange={(e) => setWriteEnv(e.target.checked)} disabled={running} />
            <span>Write .env.local from the vault so it runs</span>
          </label>
        )}
        {step && <Steps at={step} failed={Boolean(error)} writeEnv={writeEnv} />}
        {error && <p className="rounded-md bg-danger/10 px-2 py-1.5 text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} disabled={running} className="rounded-md border border-line px-3 py-1.5 text-ink hover:bg-sunken disabled:opacity-40">
            Later
          </button>
          <button onClick={() => void start()} disabled={running || !folder.trim()} className="rounded-md bg-accent px-3 py-1.5 font-medium text-on-accent disabled:opacity-40">
            {running ? "Setting up…" : error ? "Try again" : "Set it up"}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// The four steps, ticked as setUpArrival reaches each; the one running (or the one that failed) marked.
function Steps({ at, failed, writeEnv }: { at: SetupStep; failed: boolean; writeEnv: boolean }) {
  const now = STEP_ORDER.indexOf(at);
  return (
    <ol className="flex flex-col gap-0.5">
      {SETUP_STEPS.filter((s) => writeEnv || s.step !== "env").map((s) => {
        const i = STEP_ORDER.indexOf(s.step);
        const mark = i < now ? "✓" : i === now ? (failed ? "✕" : "…") : "·";
        return (
          <li key={s.step} className={i <= now ? "text-ink" : "text-faint"}>
            <span className="inline-block w-4">{mark}</span>
            {s.label}
          </li>
        );
      })}
    </ol>
  );
}
