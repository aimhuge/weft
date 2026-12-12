"use client";

import { useMemo, useState } from "react";
import { ANTIGRAVITY_DEFAULT_MODEL, CODEX_DEFAULT_MODEL, GITHUB_COPILOT_DEFAULT_MODEL, GOOSE_DEFAULT_MODEL, NO_MODEL } from "@/lib/new-thread";
import { useLimitedModels } from "@/lib/use-plan-limits";
import { gooseModelsFor } from "@/lib/goose-provider";
import { useAgyModels, useCodexModels, useGooseChoice, useNamedModels, type GooseChoice } from "@/lib/use-named-models";
import { antigravityList, cliChoiceModel, gooseNamed, modelGroups, type NamedModel } from "@/lib/model-options";
import type { Backend } from "@/lib/types";
import { isWorkerProject } from "@/lib/worker-project";
import ModelTypeahead from "./ModelTypeahead";

// Every model menu in Weft: the New thread dialog's, and each one in Settings → Models. One
// group per CLI, headed by the CLI's own name, so a model added to MODELS shows up under the
// right CLI without anyone touching this file. Every menu offers the whole list: no row is
// narrowed to one CLI, and picking a model moves that row's CLI to the one serving it.
//
// The menu is a typeahead (components/ModelTypeahead.tsx), not a native select: a native menu
// can't be typed into and draws its own list wherever the OS feels like, which on a short window
// is off the bottom of the screen and under the browser pane.
//
// No row lets the CLI choose: every row is a model. A thread with no model picked shows the model its
// CLI runs (Fable 5.1 on Claude Code), and Codex and Goose, whose model lives in their own config,
// each have one row for it ("Codex’s configured model", "Your BYOK model").
//
// The Goose group lists the models of the provider the user set up (Settings → Models → Bring your
// own key), because each provider serves its own ids: OpenRouter's "anthropic/claude-opus-4.1" is
// not Anthropic's "claude-opus-4-1", and neither is what a local Ollama runs.

export const SELECT_CLASS =
  "rounded-md border border-line-strong bg-canvas px-2.5 py-[7px] text-[12.5px] text-ink outline-none focus:border-accent";

export type PickerOption = { value: string; label: string };

// The configured-model rows of the CLIs whose model lives in their own config. Picking one moves the
// thread to that CLI with no model pinned.
const CONFIGURED: Record<string, Backend> = { [CODEX_DEFAULT_MODEL]: "codex", [GOOSE_DEFAULT_MODEL]: "goose", [GITHUB_COPILOT_DEFAULT_MODEL]: "github-copilot", [ANTIGRAVITY_DEFAULT_MODEL]: "antigravity" };

// Whether a model belongs in the menu. A Goose model shows only when the provider the user set
// up serves it (Settings → Models → Bring your own key); the models the user named always do, and
// so does the row's current pick, so the menu never shows a value it doesn't list.
function useOffered(value: string, goose: GooseChoice, offerCopilot: boolean) {
  const ready = new Set(gooseModelsFor(goose.providerId, goose.modelId));
  return (backend: Backend, id: string) => {
    if (backend === "github-copilot") return offerCopilot;
    return backend !== "goose" || id === GOOSE_DEFAULT_MODEL || id === value || ready.has(id);
  };
}

// A menu that picks the CLI too: the row's CLI, and the pick of a CLI with its own default model.
export type CliPick = { backend: Backend; onPick: (backend: Backend) => void };

export default function ModelSelect({
  value,
  label,
  leading = [],
  onChange,
  cli,
  className = SELECT_CLASS,
  cwd,
}: {
  value: string;
  label: string;
  leading?: PickerOption[];
  onChange: (value: string) => void;
  // Given, the menu is the CLI picker too: a configured-model row moves the thread to its CLI.
  cli?: CliPick;
  // The select's own look; a caller that draws the box around it passes a bare one.
  className?: string;
  // The thread's project: a worker's marks the worker's own capped models (lib/use-plan-limits.ts). None is this Mac's.
  cwd?: string | null;
}) {
  // The models that have hit their own cap, as a set. The hook is called here and the set is
  // memoized from its result, so the groups below don't change on every render.
  const limited = useLimitedModels(cwd);
  const atLimit = useMemo(() => new Set(limited.map((l) => l.model)), [limited]);
  const goose = useGooseChoice();
  const shown = cli && value === NO_MODEL ? cliChoiceModel(cli.backend) || configuredRow(cli.backend) : value;
  const offered = useOffered(value, goose, !isWorkerProject(cwd) || shown === GITHUB_COPILOT_DEFAULT_MODEL);
  const names = useNamedModels();
  // The Antigravity group lists what agy last said this account may use (lib/antigravity-models.ts).
  const agy = useAgyModels();
  // The Codex group: the shipped list plus any model Codex itself listed since (lib/codex-live.ts).
  const codex = useCodexModels();
  const lists = useMemo(() => ({ antigravity: antigravityList(agy), codex: [...codex] }), [agy, codex]);

  // The models the user named, per CLI. A name is a Goose name — the setting is `gooseNamedModels`
  // and the only place a name can be given is the Goose section of Settings — so a named model
  // shows under Goose even when another CLI's list names the same id ("puku-ai-2.8" is puku-cli's
  // own id, and a user who named it there is serving it through Goose).
  //
  // The Goose provider's own models come along, listed by their id: each provider serves its own
  // ids (OpenRouter's "anthropic/claude-opus-4.1" is not Anthropic's "claude-opus-4-1"), so the
  // menu lists the ones the provider the user chose actually has. The model the provider is
  // configured to run is always one of them, named or not.
  const named = useMemo(() => {
    const byBackend: Partial<Record<Backend, NamedModel[]>> = {};
    // The names are Goose's, so a name that is also another CLI's id still belongs to Goose.
    const gooseNames = gooseNamed(names, goose.modelId);
    for (const model of gooseNames) {
      byBackend.goose = [...(byBackend.goose ?? []), model];
    }
    if (goose.providerId) {
      const served = gooseModelsFor(goose.providerId, goose.modelId);
      const already = new Set(gooseNames.map((m) => m.id));
      const rows = served.filter((id) => !already.has(id)).map((id) => ({ id, name: id }));
      byBackend.goose = [...(byBackend.goose ?? []), ...rows];
    }
    return byBackend;
  }, [names, goose.providerId, goose.modelId]);

  const groups = useMemo(
    () =>
      modelGroups({
        named,
        atLimit,
        offer: offered,
        lists,
      }),
    [named, atLimit, offered, lists],
  );

  function pick(next: string) {
    const backend = CONFIGURED[next];
    if (cli && backend) {
      cli.onPick(backend);
      return;
    }
    onChange(next);
  }

  // The leading options (e.g. "Card's own model") ride at the top of the list, above the CLIs.
  const leadingRows = leading.map((o) => ({
    value: o.value,
    label: o.label,
    backend: "" as unknown as Backend,
  }));

  const allGroups = leadingRows.length
    ? [{ backend: "leading" as unknown as Backend, heading: "", rows: leadingRows }, ...groups]
    : groups;

  return (
    <ModelTypeahead
      value={shown}
      groups={allGroups}
      onChange={pick}
      label={label}
      className={className}
    />
  );
}

// The configured-model row of a CLI with no model of its own to name, or NO_MODEL.
function configuredRow(backend: Backend): string {
  return Object.keys(CONFIGURED).find((id) => CONFIGURED[id] === backend) ?? NO_MODEL;
}

// A Settings value that saves as soon as it changes, and goes back with the reason if the save fails.
export function useSavedPick<T>(initial: T, save: (value: T) => Promise<unknown>) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  function pick(next: T) {
    const before = value;
    setValue(next);
    setError(null);
    save(next).catch((err: unknown) => {
      setValue(before);
      setError(`Couldn’t save: ${err instanceof Error ? err.message : String(err)}`);
    });
  }
  return [value, pick, error] as const;
}
