import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ~/.weft/codex-models.json: what Codex's app-server last answered to model/list.

let dir = "";

async function load() {
  vi.resetModules();
  delete (globalThis as Record<string, unknown>).__weftCodexModels;
  return { ...(await import("./codex-models")), ...(await import("./new-thread")) };
}

const file = () => path.join(dir, "codex-models.json");
const ANSWER = { data: [{ id: "gpt-7-nova", displayName: "GPT-7-Nova", hidden: false }, { id: "gpt-6.2-sol", displayName: "GPT-6.2-Sol", hidden: false }], nextCursor: null };
const client = (answer: Promise<unknown>) => ({ aside: vi.fn(() => answer) as <T>(method: string, params: object) => Promise<T> });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "weft-codex-models-"));
  process.env.WEFT_DATA = dir;
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("codexModels", () => {
  it("is empty before Codex ever answered, and leaves the shipped list alone", async () => {
    const m = await load();
    expect(m.codexModels()).toEqual([]);
    expect(m.MODELS.codex.some((x) => x.id === "gpt-7-nova")).toBe(false);
  });

  it("reads the saved answer and folds it into MODELS.codex", async () => {
    fs.writeFileSync(file(), JSON.stringify([{ id: "gpt-7-nova", label: "GPT-7 Nova" }]));
    const m = await load();
    expect(m.codexModels()).toEqual([{ id: "gpt-7-nova", label: "GPT-7 Nova" }]);
    expect(m.backendFor("gpt-7-nova")).toBe("codex");
  });

  it("treats a broken or foreign file as no answer", async () => {
    fs.writeFileSync(file(), JSON.stringify({ nope: true }));
    expect((await load()).codexModels()).toEqual([]);
    fs.writeFileSync(file(), "{");
    expect((await load()).codexModels()).toEqual([]);
  });
});

describe("rememberCodexModels", () => {
  it("saves a new answer and folds it in; the same answer writes nothing", async () => {
    const m = await load();
    m.rememberCodexModels(ANSWER);
    expect(JSON.parse(fs.readFileSync(file(), "utf8"))).toEqual([{ id: "gpt-7-nova", label: "GPT-7 Nova" }, { id: "gpt-6.2-sol", label: "GPT-6.2 Sol" }]);
    expect(m.isModelValue("gpt-7-nova")).toBe(true);
    const write = vi.spyOn(fs, "writeFileSync");
    m.rememberCodexModels(ANSWER);
    expect(write).not.toHaveBeenCalled();
  });

  it("keeps the old list for anything that isn't an answer", async () => {
    const m = await load();
    m.rememberCodexModels({ error: "nope" });
    expect(fs.existsSync(file())).toBe(false);
  });

  it("keeps the list in memory when the write fails", async () => {
    const m = await load();
    vi.spyOn(fs, "writeFileSync").mockImplementation(() => { throw new Error("disk full"); });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    m.rememberCodexModels(ANSWER);
    expect(m.codexModels()).toHaveLength(2);
    expect(warn).toHaveBeenCalled();
  });
});

describe("refreshCodexModels", () => {
  it("asks model/list on the side, then not again for ten minutes", async () => {
    const m = await load();
    const c = client(Promise.resolve(ANSWER));
    await m.refreshCodexModels(c, 1_000_000);
    expect(c.aside).toHaveBeenCalledWith("model/list", { limit: 100 });
    expect(m.codexModels()).toHaveLength(2);
    await m.refreshCodexModels(c, 1_000_000 + m.CODEX_MODELS_REFRESH_MS - 1);
    expect(c.aside).toHaveBeenCalledOnce();
    await m.refreshCodexModels(c, 1_000_000 + m.CODEX_MODELS_REFRESH_MS);
    expect(c.aside).toHaveBeenCalledTimes(2);
  });

  it("swallows a Codex without model/list, and asks again next time", async () => {
    const m = await load();
    const c = client(Promise.reject(new Error("Method not found")));
    await expect(m.refreshCodexModels(c, 1_000_000)).resolves.toBeUndefined();
    await m.refreshCodexModels(c, 1_000_001);
    expect(c.aside).toHaveBeenCalledTimes(2);
    expect(m.codexModels()).toEqual([]);
  });
});
