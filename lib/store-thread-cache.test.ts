import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Card, ThreadItem } from "./types";

// store.ts reads WEFT_DATA once at import: a fresh temp dir and module per test, never the real ~/.weft.
let dir: string;
const g = globalThis as unknown as { __weftState?: { threads: Map<string, ThreadItem[]> } };

async function load() {
  vi.resetModules();
  delete g.__weftState;
  return import("./store");
}

const input = { title: "t", prompt: "p", cwd: "/tmp", backend: "claude", pictures: 0 } as Omit<Card, "id" | "column" | "createdAt" | "updatedAt">;
const say = (text: string): ThreadItem => ({ kind: "user", text, at: 1 });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "weft-thread-cache-"));
  process.env.WEFT_DATA = dir;
});
afterEach(() => {
  delete g.__weftState;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("the store's thread cache", () => {
  it("holds at most twenty threads, and reads a dropped one back from disk with every write", async () => {
    const store = await load();
    for (let i = 0; i < 25; i++) {
      store.createCard(input, `c${i}`);
      store.appendThread(`c${i}`, say(`hello ${i}`));
    }
    const threads = g.__weftState?.threads;
    expect(threads?.size).toBe(20);
    expect(threads?.has("c0")).toBe(false);
    store.appendThread("c0", say("again"));
    expect(store.getThread("c0").map((i) => (i as { text: string }).text)).toEqual(["hello 0", "again"]);
    expect(threads?.size).toBe(20);
    expect(threads?.has("c5")).toBe(false);
  });

  it("keeps a thread it just read, replaced, folded or cleared as the most recent", async () => {
    const store = await load();
    store.createCard(input, "a");
    store.replaceThread("a", [say("one"), say("two")]);
    store.dropThreadFrom("a", 1);
    expect(store.getThread("a")).toHaveLength(1);
    store.clearThread("a");
    expect(store.getThread("a")).toEqual([]);
    expect([...(g.__weftState?.threads.keys() ?? [])].at(-1)).toBe("a");
  });
});
