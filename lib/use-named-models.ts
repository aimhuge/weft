"use client";

import { useEffect, useSyncExternalStore } from "react";
import { apiFetch } from "./api-client";
import { adoptCodexModels, isCodexList, type CodexModel } from "./codex-live";
import { MODELS } from "./new-thread";

// What a model menu needs from Settings → Models: the names the user gave their models, and the
// Goose provider they set up (so the menu lists that provider's models, not another's).
//
// The board reads these from /api/settings rather than importing lib/goose-models.ts, which reads
// the settings file off disk with node:fs — a browser chunk can't hold that, so importing it took
// the whole board down (lib/client-graph.ts's leak check).

// One named model: the id that runs, and the name the user reads.
export interface NamedModel {
  id: string;
  name: string;
}

// The Goose setup the menu lists models for.
export interface GooseChoice {
  providerId: string;
  modelId: string;
}

// A model agy said this Antigravity account may use (lib/antigravity-models.ts).
export interface AgyModel {
  id: string;
  label: string;
}

const NO_AGY: AgyModel[] = [];

// The Codex menu's rows: MODELS.codex, with what Codex last listed folded in (lib/codex-live.ts). A new array whenever
// the list changes, so a menu that reads useCodexModels renders again.
let codex: readonly CodexModel[] = MODELS.codex.slice();

let named: NamedModel[] = [];
let agy: AgyModel[] = NO_AGY;
let goose: GooseChoice = { providerId: "", modelId: "" };
let loaded = false;
// When the route was last asked, so a focus doesn't ask again within MODELS_REFRESH_MS.
let askedAt = 0;
const listeners = new Set<() => void>();

function publish(models: NamedModel[], choice: GooseChoice, agyModels: AgyModel[] = NO_AGY, codexModels: unknown = []) {
  if (isCodexList(codexModels) && adoptCodexModels(codexModels)) codex = MODELS.codex.slice();
  named = models;
  agy = agyModels;
  goose = choice;
  loaded = true;
  for (const listener of listeners) listener();
}

export function loadNamedModels(): Promise<void> {
  askedAt = Date.now();
  return apiFetch("/api/settings")
    .then((res) => (res.ok ? res.json() : null))
    .then((body: { gooseNamedModels?: NamedModel[]; gooseProviderId?: string; gooseModelId?: string; antigravityModels?: AgyModel[]; codexModels?: CodexModel[] } | null) => {
      publish(
        body?.gooseNamedModels ?? [],
        { providerId: body?.gooseProviderId ?? "", modelId: body?.gooseModelId ?? "" },
        body?.antigravityModels ?? NO_AGY,
        body?.codexModels,
      );
    })
    .catch(() => {
      // The settings route isn't there (the web board): no names, and the menu shows the raw ids.
      publish([], { providerId: "", modelId: "" });
    });
}

// How long a focus waits before asking again: the lists change when a thread runs, not by the second.
export const MODELS_REFRESH_MS = 60_000;

/** Asks the route again when the window comes back, so a model Codex or agy started offering shows without a restart. */
function refreshOnFocus() {
  if (typeof window === "undefined" || !loaded || Date.now() - askedAt < MODELS_REFRESH_MS) return;
  void loadNamedModels();
}

function subscribe(listener: () => void) {
  if (!listeners.size && typeof window !== "undefined") window.addEventListener("focus", refreshOnFocus);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && typeof window !== "undefined") window.removeEventListener("focus", refreshOnFocus);
  };
}

// The named models the server last sent, empty until it answers.
export function useNamedModels(): NamedModel[] {
  useEffect(() => {
    if (!loaded) void loadNamedModels();
  }, []);
  return useSyncExternalStore(
    subscribe,
    () => named,
    () => [] as NamedModel[],
  );
}

/** The Goose provider the user set up and the model it runs, empty until the server answers. */
export function useGooseChoice(): GooseChoice {
  useEffect(() => {
    if (!loaded) void loadNamedModels();
  }, []);
  return useSyncExternalStore(
    subscribe,
    () => goose,
    () => ({ providerId: "", modelId: "" }),
  );
}

/** The models agy last said this Antigravity account may use, empty until the server answers (or before any thread ran). */
export function useAgyModels(): AgyModel[] {
  useEffect(() => {
    if (!loaded) void loadNamedModels();
  }, []);
  return useSyncExternalStore(
    subscribe,
    () => agy,
    () => NO_AGY,
  );
}

/** The Codex menu's rows: the shipped list plus any model Codex listed that this build doesn't know yet. */
export function useCodexModels(): readonly CodexModel[] {
  useEffect(() => {
    if (!loaded) void loadNamedModels();
  }, []);
  return useSyncExternalStore(subscribe, () => codex, () => codex);
}

// For tests: forget what was loaded, so the next hook asks the route again.
export function resetNamedModels() {
  named = [];
  agy = NO_AGY;
  goose = { providerId: "", modelId: "" };
  loaded = false;
  askedAt = 0;
}
