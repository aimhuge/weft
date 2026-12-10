"use client";

import { useState, type ReactNode } from "react";
import { api } from "@/lib/client";
import { folderName } from "@/lib/format";
import { closeIntake, intakeActions, useOpenIntake } from "@/lib/intake-open";
import { runCardTitle, runPrompt } from "@/lib/intake-run";
import Modal from "./Modal";
import IntakeTeam from "./IntakeTeam";
import { HintText } from "./SecretRow";

// What the project intake took in when a project opened (lib/project-intake.ts): the secrets it moved into 🔐, the
// blanks left to fill with where to get each, the webhooks to register and any committed .env file to rotate.
// The import already happened when this opens. Two buttons: Later, and "Get it running", which starts a card that
// installs the project, gets the blank keys from you, registers the webhooks and starts the dev server
// (lib/intake-run.ts). Nothing here shows a value.

const button = "rounded-md border border-line px-3 py-1.5 text-[12.5px] text-ink hover:bg-sunken disabled:opacity-40";
const primary = "rounded-md bg-accent px-3 py-1.5 text-[12.5px] font-medium text-on-accent";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-faint">{title}</h3>
      {children}
    </section>
  );
}

const Name = ({ children }: { children: ReactNode }) => <code className="break-all rounded bg-sunken px-1 font-mono text-[11.5px] text-ink">{children}</code>;

export default function IntakeDialog() {
  const open = useOpenIntake();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!open) return null;
  const { folder, result } = open;
  const d = result.details ?? { imported: [], blanks: [], hooks: [] };
  const files = [...new Set(d.imported.map((i) => i.file))];

  const getRunning = async () => {
    setStarting(true);
    setError(null);
    try {
      const { card } = await api.create({ title: runCardTitle(folder), prompt: runPrompt(folder, result), cwd: folder, backend: "claude", start: true });
      closeIntake();
      intakeActions()?.select(card.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStarting(false);
    }
  };

  return (
    <Modal title={`📥 Weft took in ${folderName(folder)}`} onClose={closeIntake} placement="top" className="w-full max-w-[560px]">
      <div className="flex max-h-[65vh] flex-col gap-3 overflow-y-auto px-4 pb-2 pt-1 text-[12.5px]">
        {files.map((file) => (
          <Section key={file} title={`✓ Moved into 🔐 from ${file}`}>
            <p className="flex flex-wrap gap-1">
              {d.imported.filter((i) => i.file === file).map((i) => <Name key={i.name}>{i.name}</Name>)}
            </p>
          </Section>
        ))}
        {d.team && (
          <Section title="Shared vault">
            <IntakeTeam key={d.team.join.vaultId} folder={folder} team={d.team} />
          </Section>
        )}
        {d.blanks.length > 0 && (
          <Section title={`Blanks to fill in · ${d.blanks.length}`}>
            <ul className="flex flex-col gap-1.5">
              {d.blanks.map((b) => (
                <li key={b.name}>
                  <Name>{b.name}</Name> <span className="text-[11px] text-faint">· {b.source}</span>
                  {b.hint && <HintText hint={b.hint} onOpen={closeIntake} />}
                </li>
              ))}
            </ul>
          </Section>
        )}
        {d.hooks.length > 0 && (
          <Section title={`🪝 Webhooks to register · ${d.hooks.length}`}>
            <ul className="flex flex-col gap-1.5">
              {d.hooks.map((h) => (
                <li key={h.target}>
                  <Name>{h.name}</Name> <span className="text-[11px] text-faint">{new URL(h.target, "http://localhost").pathname}</span>
                  {h.hint && <HintText hint={h.hint} onOpen={closeIntake} />}
                </li>
              ))}
            </ul>
          </Section>
        )}
        {result.tracked.length > 0 && (
          <Section title="⚠ Rotate these keys">
            <p className="text-warn">
              {result.tracked.join(", ")} {result.tracked.length > 1 ? "are committed to git, so their" : "is committed to git, so its"} keys are in the history.
              Weft didn&apos;t import them: make new ones at each provider and keep those in 🔐.
            </p>
          </Section>
        )}
        {error && <p className="text-[12px] text-danger">{error}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-4 py-3">
        <button type="button" onClick={closeIntake} className={button}>
          Later
        </button>
        <button type="button" autoFocus disabled={starting} onClick={() => void getRunning()} className={`${primary} disabled:opacity-60`}>
          {starting ? "Starting…" : "▶ Get it running"}
        </button>
      </div>
    </Modal>
  );
}
