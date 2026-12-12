import { ALL_MODEL_IDS, CODEX_DEFAULT_MODEL, MODELS } from "./new-thread";

// Codex's models as Codex itself lists them, folded into the fixed list so a new GPT model shows up without a Weft release.
//
// Codex's app-server answers `model/list` with the models this account may pick ({ data: [{ id, displayName, hidden }] }).
// lib/codex-models.ts asks it whenever a Codex thread connects and keeps the answer in ~/.weft/codex-models.json; the board
// gets it through /api/settings (lib/use-named-models.ts). Both sides hand it to adoptCodexModels, which puts any model
// the fixed list doesn't name into MODELS.codex and ALL_MODEL_IDS in place: every menu, label and check that reads them
// (backendFor, modelOn, isModelValue, modelLabel) then knows the new model too, with nothing else to change.
//
// This file is client-safe (no node:fs): the board imports it.

export interface CodexModel {
  id: string;
  label: string;
}

// The list Weft ships, before any live model joined it: what a new answer is folded into again.
const SHIPPED = MODELS.codex.slice();

/** "GPT-6.2-Sol" reads "GPT-6.2 Sol", like the shipped labels; any other name stays as Codex gave it. */
export function codexLabel(name: string): string {
  return name.replace(/^(GPT-\d+(?:\.\d+)*)-(?=\S)/, "$1 ");
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** The models in a `model/list` answer, each once and none hidden, or null when it isn't one. */
export function parseCodexModels(result: unknown): CodexModel[] | null {
  const data = (result as { data?: unknown } | null | undefined)?.data;
  if (!Array.isArray(data)) return null;
  const seen = new Set<string>();
  const out: CodexModel[] = [];
  for (const entry of data as unknown[]) {
    const model = (entry ?? {}) as { id?: unknown; model?: unknown; displayName?: unknown; hidden?: unknown };
    const id = text(model.id) || text(model.model);
    if (!id || model.hidden === true || seen.has(id) || id === CODEX_DEFAULT_MODEL) continue;
    seen.add(id);
    out.push({ id, label: codexLabel(text(model.displayName) || id) });
  }
  return out.length ? out : null;
}

/** Whether a value is a list of { id, label } (a saved answer read back, or what the settings route sent). */
export function isCodexList(value: unknown): value is CodexModel[] {
  return Array.isArray(value) && value.every((m) => typeof (m as CodexModel | null)?.id === "string" && typeof (m as CodexModel).label === "string");
}

/**
 * Folds Codex's live list into MODELS.codex: Codex's own row first, then the models only Codex names (the new ones, in
 * Codex's order), then the shipped list. A shipped model keeps its shipped label. Returns whether the list changed.
 */
export function adoptCodexModels(live: CodexModel[]): boolean {
  const shipped = new Set(SHIPPED.map((m) => m.id));
  const added = live.filter((m) => !shipped.has(m.id) && m.id !== CODEX_DEFAULT_MODEL);
  const [own, ...rest] = SHIPPED;
  const next = [...(own ? [own] : []), ...added.map(({ id, label }) => ({ id, label })), ...rest];
  if (JSON.stringify(next) === JSON.stringify(MODELS.codex)) return false;
  const elsewhere = (id: string) => Object.entries(MODELS).some(([b, list]) => b !== "codex" && list.some((m) => m.id === id));
  for (const m of MODELS.codex) if (!shipped.has(m.id) && !elsewhere(m.id)) ALL_MODEL_IDS.delete(m.id);
  MODELS.codex.splice(0, MODELS.codex.length, ...next);
  for (const m of added) ALL_MODEL_IDS.add(m.id);
  return true;
}
