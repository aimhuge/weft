import type { ThreadItem } from "./types";

// How many card threads the store keeps parsed in memory. Every change to a thread is written to disk
// as it happens (lib/store.ts), so a thread dropped from here is only re-read, never lost. Uncapped, a
// long-running server held every thread anything had ever read (607 after 8 hours, hundreds of MB).
export const THREAD_CACHE_SIZE = 20;

/** Puts `items` in as the most recently used thread, dropping the least recently used past the cap. */
export function remember(cache: Map<string, ThreadItem[]>, id: string, items: ThreadItem[], size = THREAD_CACHE_SIZE): ThreadItem[] {
  // A Map iterates in insertion order, so re-inserting moves the thread to the end: the oldest is first.
  cache.delete(id);
  cache.set(id, items);
  for (const oldest of cache.keys()) {
    if (cache.size <= size) break;
    cache.delete(oldest);
  }
  return items;
}
