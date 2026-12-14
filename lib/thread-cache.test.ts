import { describe, expect, it } from "vitest";
import { remember, THREAD_CACHE_SIZE } from "./thread-cache";
import type { ThreadItem } from "./types";

const items = (text: string): ThreadItem[] => [{ kind: "user", text, at: 1 }];

describe("remember", () => {
  it("keeps twenty threads by default", () => {
    expect(THREAD_CACHE_SIZE).toBe(20);
    const cache = new Map<string, ThreadItem[]>();
    for (let i = 0; i < 25; i++) remember(cache, `c${i}`, items(`${i}`));
    expect(cache.size).toBe(20);
    expect([...cache.keys()][0]).toBe("c5");
  });

  it("drops the least recently used, counting a re-remembered thread as fresh", () => {
    const cache = new Map<string, ThreadItem[]>();
    remember(cache, "a", items("a"), 2);
    remember(cache, "b", items("b"), 2);
    const again = items("a2");
    expect(remember(cache, "a", again, 2)).toBe(again);
    remember(cache, "c", items("c"), 2);
    expect([...cache.keys()]).toEqual(["a", "c"]);
    expect(cache.get("a")).toBe(again);
  });
});
