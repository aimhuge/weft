import fs from "node:fs";
import path from "node:path";
import { adoptCodexModels, isCodexList, parseCodexModels, type CodexModel } from "./codex-live";
import { globalSingleton } from "./global-singleton";
import { DATA_DIR } from "./store";

// The models Codex last said this account may pick, kept on disk so the menus have them before any Codex thread runs.
//
// lib/codex-runner.ts calls refreshCodexModels once a thread's app-server is up: one `model/list` on the connection it
// already has, off the turn's path. The answer goes to ~/.weft/codex-models.json and into MODELS.codex
// (lib/codex-live.ts), and /api/settings hands it to the board, which folds it in too. A file of its own, like
// antigravity-models.json: it is what Codex said, not something the user set.

// A function, not a constant: the store's DATA_DIR is read when the list is, not when a route merely imports this file.
export const codexModelsFile = () => path.join(DATA_DIR, "codex-models.json");

// Ask again at most this often: a new model is rare, and every Codex thread that connects would otherwise ask.
export const CODEX_MODELS_REFRESH_MS = 10 * 60_000;

const cache = () => globalSingleton<{ models: CodexModel[] | null; askedAt: number }>("__weftCodexModels", () => ({ models: null, askedAt: 0 }));

/**
 * The models Codex last listed (read once from disk), folded into this module graph's MODELS.codex on every call: a
 * route bundle or a dev reload can hold its own copy of lib/new-thread.ts, so each caller folds into the one it reads.
 * Cheap when nothing changed (adoptCodexModels compares first). Empty before the first answer.
 */
export function codexModels(): CodexModel[] {
  const c = cache();
  if (!c.models) {
    try {
      const saved: unknown = JSON.parse(fs.readFileSync(codexModelsFile(), "utf8"));
      c.models = isCodexList(saved) ? saved : [];
    } catch {
      c.models = [];
    }
  }
  adoptCodexModels(c.models);
  return c.models;
}

/** Keeps a `model/list` answer. Anything that isn't one, and the old list stays. */
export function rememberCodexModels(result: unknown): void {
  const parsed = parseCodexModels(result);
  if (!parsed) return;
  if (JSON.stringify(parsed) === JSON.stringify(codexModels())) return;
  cache().models = parsed;
  adoptCodexModels(parsed);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(codexModelsFile(), JSON.stringify(parsed, null, 2));
  } catch (err) {
    // A failed write costs the next launch the list, not this thread: the menus still read the copy in memory.
    console.warn("couldn't save Codex's models", err);
  }
}

/** Asks a connected app-server for its models, at most every CODEX_MODELS_REFRESH_MS. Never throws: a thread never waits on it. */
export async function refreshCodexModels(client: { aside<T>(method: string, params: object): Promise<T> }, now = Date.now()): Promise<void> {
  const c = cache();
  if (now - c.askedAt < CODEX_MODELS_REFRESH_MS) return;
  c.askedAt = now;
  try {
    rememberCodexModels(await client.aside<unknown>("model/list", { limit: 100 }));
  } catch {
    // An older Codex without model/list, or a connection that closed: the shipped list and the last answer stay.
    c.askedAt = 0;
  }
}
