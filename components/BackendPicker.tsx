"use client";

import { useEffect, useRef, useState } from "react";
import { backendPick } from "@/lib/backend-pick";
import { patchNow } from "@/lib/optimistic-cards";
import { isLive } from "@/lib/format";
import { hostOf } from "@/lib/project-host";
import { antigravityList, agyRowValue } from "@/lib/model-options";
import { ANTIGRAVITY_DEFAULT_MODEL, BACKENDS, CODEX_DEFAULT_MODEL, GITHUB_COPILOT_DEFAULT_MODEL, MODELS, NO_MODEL, bareModel, runningOn } from "@/lib/new-thread";
import { BACKEND_LABELS, type Backend, type Card } from "@/lib/types";
import { useEscape } from "@/lib/use-escape";
import { useAgyModels, useCodexModels } from "@/lib/use-named-models";
import { useLimitedModels } from "@/lib/use-plan-limits";
import { isWorkerCard } from "@/lib/worker-project";
import { useUiText } from "@/lib/ui-language";
import { BackendBadge } from "./CardView";
import Icon from "./Icon";

function pickableBackends(card: Card) {
  return isWorkerCard(card) ? BACKENDS.filter((backend) => backend.id !== "github-copilot") : BACKENDS;
}

// A clickable version of the CLI chip for the thread header. Click it and pick a model: one of this
// CLI's swaps the open CLI's model, one of the other CLI's switches CLI and the next turn runs there
// (stop the thread first). No replay by default — that's the rate-limit banner's job (and it
// always replays). In a reply composer the menu opens upward, since the box sits at the bottom of its window.
// The row the picker marks: the card's model, or the configured-model row of a CLI that names none of its own.
// Codex's "Codex default" is the same idea under its own name, so it reads as the default too.
function selectedModelOf(card: Card, model: string | undefined): string | undefined {
  if (card.backend === "codex" && (!model || model === "Codex")) return CODEX_DEFAULT_MODEL;
  if (card.backend === "github-copilot") return GITHUB_COPILOT_DEFAULT_MODEL;
  if (card.backend === "antigravity" && !model) return ANTIGRAVITY_DEFAULT_MODEL;
  return model;
}

export default function BackendPicker({ card, up = false }: { card: Card; up?: boolean }) {
  const t = useUiText();
  // Without a "[1m]" context suffix, so it matches a MODELS id.
  const model = runningOn(card).model?.replace(/\[[^\]]*\]$/, "");
  // "" is the CLI's own choice — the card's own model, when it has one.
  const selectedModel = selectedModelOf(card, model);
  const onDefault = !selectedModel || [CODEX_DEFAULT_MODEL, GITHUB_COPILOT_DEFAULT_MODEL, ANTIGRAVITY_DEFAULT_MODEL].includes(selectedModel);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const live = isLive(card);
  const atLimit = new Set(useLimitedModels(card.cwd).map((l) => l.model));
  const backends = pickableBackends(card);
  // Antigravity lists what agy last said this account may use; its ids beyond the fixed list go as "agy:<id>".
  const agy = antigravityList(useAgyModels());
  // Codex lists the shipped models plus any Codex itself listed since (lib/codex-live.ts).
  const codex = useCodexModels();
  useEscape(open, () => setOpen(false));

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", away);
    return () => window.removeEventListener("pointerdown", away);
  }, [open]);

  function pick(next: Backend, id: string) {
    // The same model again is a no-op; "Default model" on a card already on it is too.
    if (next === card.backend && (bareModel(id) === selectedModel || (id === NO_MODEL && onDefault))) return;
    setError(null);
    // The new CLI and model show on the card at once (lib/optimistic-cards.ts). A live thread can't change CLI, but
    // the user may still pick a model on this CLI; when a move is refused, say why instead of failing silently.
    const pickNow = backendPick(card, next, id);
    if ("refused" in pickNow) {
      setError(pickNow.refused);
      return;
    }
    // The card's host switches it (lib/project-host.ts): this Mac's route, or a worker's card.switchBackend.
    void patchNow(card.id, pickNow.patch, () => hostOf(card).act("card.switchBackend", { id: card.id, backend: next, replay: false, model: id })).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      setError(message.replace(/^Error:\s*/, "") || t("Couldn't switch."));
    });
  }

  const row = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px] hover:bg-accent-soft disabled:opacity-40 disabled:hover:bg-transparent";
  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={`${t("Switch model")}（当前：${t(BACKEND_LABELS[card.backend])}）`}
        aria-expanded={open}
        title={t("Switch model or CLI")}
        className="flex max-w-full items-center gap-1 rounded"
      >
        <BackendBadge backend={card.backend} card={card} />
        {up && <Icon name="chevronDown" size={12} className="shrink-0 text-muted" />}
      </button>
      {open && (
        <div className={`absolute left-0 z-30 max-h-[60vh] w-48 overflow-y-auto rounded-lg ${up ? "bottom-full mb-1" : "top-full mt-1"} border border-line bg-panel p-1 shadow-lg`}>
          <div role="group" aria-label={t("Default")}>
            <button
              type="button"
              onClick={() => pick(card.backend, NO_MODEL)}
              className={row}
              aria-pressed={onDefault}
            >
              <span className="flex w-[14px] shrink-0 justify-center text-accent">
                {onDefault && <Icon name="check" size={13} />}
              </span>
              <span className="flex-1 font-medium text-ink">{t("Default model")}</span>
            </button>
          </div>
          {backends.map((b) => (
            <div key={b.id} role="group" aria-label={b.label}>
              <p className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium text-faint">{b.label}</p>
              {(b.id === "antigravity" ? agy : b.id === "codex" ? codex : MODELS[b.id]).map((m) => {
                const on = card.backend === b.id && selectedModel === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => pick(b.id, b.id === "antigravity" ? agyRowValue(m.id) : m.id)}
                    className={row}
                    aria-pressed={on}
                  >
                    <span className="flex w-[14px] shrink-0 justify-center text-accent">
                      {on && <Icon name="check" size={13} />}
                    </span>
                    <span className="flex-1 font-medium text-ink">
                      {m.label}
                      {atLimit.has(m.id) && <span className="ml-1 text-[11px] text-faint">{t("— at its limit")}</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
          {live && <p className="px-2 pb-1 pt-1.5 text-[11px] leading-snug text-faint">{t("Stop the thread to switch CLI.")}</p>}
          {error && <p role="alert" className="px-2 pb-1 pt-1.5 text-[11px] leading-snug text-danger">{error}</p>}
        </div>
      )}
    </div>
  );
}
