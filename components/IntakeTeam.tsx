"use client";

import { useState } from "react";
import type { IntakeTeam as Team } from "@/lib/intake-types";
import { teamLead } from "@/lib/intake-run";
import { receivedText } from "@/lib/vault-shared";
import { vaultBridge } from "@/lib/vault-view";

// The intake screen's section for keys the workspace's shared vault already holds, on a Mac that isn't in it yet
// (electron/vault-intake-team.cjs): their names, and the one next step instead of a trip to each provider. Accept
// for a vault another Mac sent here (or an admin approved), Ask to join otherwise, with Send to… on the Mac that has
// it named first, since that's the main path (docs/architecture/teams-vault.md, "Sending a vault to another Mac").

const act = "shrink-0 rounded-md bg-accent px-2 py-0.5 text-[11.5px] font-medium text-on-accent disabled:opacity-50";

type Phase = Team["join"]["state"] | "opened";

function stepText(team: Team, phase: Phase): string {
  if (phase === "opened") return "Opened here: these come from your team's vault now.";
  if (phase === "asked") return `Waiting for an admin to approve this Mac. Its fingerprint: ${team.join.fingerprint}`;
  if (phase === "granted") return `${receivedText(team.join)}.`;
  return "For your own Macs, check Settings → Devices for iCloud Keychain or email confirmation. A teammate can use Send to… in Settings → Secrets.";
}

export default function IntakeTeam({ folder, team }: { folder: string; team: Team }) {
  const [phase, setPhase] = useState<Phase>(team.join.state);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bridge = vaultBridge();
  const action = phase === "granted" ? (team.join.from ? "Accept" : "Open shared vault") : phase === "none" ? "Ask to join" : null;

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      if (phase === "granted") {
        const r = await bridge?.join?.(folder, team.join);
        if (r?.joined) setPhase("opened");
      } else if (bridge?.requestJoin) {
        await bridge.requestJoin(team.join.vaultId);
        setPhase("asked");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-ink">{teamLead(team)}:</p>
      <p className="flex flex-wrap gap-1">
        {team.names.map((n) => (
          <code key={n} className="break-all rounded bg-sunken px-1 font-mono text-[11.5px] text-ink">
            {n}
          </code>
        ))}
      </p>
      <div className="flex items-center gap-2 rounded-md border border-accent/40 bg-accent-soft px-2 py-1.5 text-[11.5px] leading-snug text-accent">
        <span className="min-w-0 flex-1 break-words">{stepText(team, phase)}</span>
        {action && (phase === "granted" ? typeof bridge?.join === "function" : typeof bridge?.requestJoin === "function") && (
          <button type="button" disabled={busy} onClick={() => void run()} className={act}>
            {action}
          </button>
        )}
      </div>
      {error && <p className="text-[12px] text-danger">{error}</p>}
    </div>
  );
}
