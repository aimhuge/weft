import type { ThreadItem } from "./types";

const LOCAL_URL = /https?:\/\/(?:localhost|127\.0\.0\.1):\d+/g;
const LOCAL_PAGE = /^https?:\/\/(?:localhost|127\.0\.0\.1):\d+(?:[/?#]|$)/i;
const OPENED_PAGE = /^Opened (\S+)(?: —(?: |$)| at its private address |$)/;

function isBrowserOpen(item: ThreadItem): item is Extract<ThreadItem, { kind: "tool" }> {
  return item.kind === "tool" && item.name.endsWith("browser__open_url") && !item.isError;
}

function openedLocalPage(items: ThreadItem[], self: string): string | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (!item || !isBrowserOpen(item) || !item.result) continue;
    // A successful result can include the full landing URL even when the
    // tool summary had to truncate the requested address.
    const firstLine = item.result.split("\n", 1)[0] ?? "";
    const landed = OPENED_PAGE.exec(firstLine)?.[1];
    if (!landed) continue;
    // Tool results can mask a configured site origin. Use the original request
    // when the documented success result contains a redaction marker.
    const target = landed.startsWith("‹") ? item.summary.trim() : landed;
    if (!LOCAL_PAGE.test(target) || target.endsWith("…")) continue;
    try {
      const url = new URL(target);
      if (url.origin.replace("localhost", "127.0.0.1") !== self) return url.href;
    } catch {
      // A malformed address is not a review destination.
    }
  }
  return undefined;
}

// What a thread item says about where its app is: the thread's own words and the pages it opened in
// the pane. Not other tools' output: a grep or a test run lists every address in the code (Weft's own
// tests use a fake http://127.0.0.1:4567), and the most-mentioned one would open a dead port.
function mentions(item: ThreadItem): string {
  if (item.kind === "assistant") return item.text;
  if (isBrowserOpen(item)) return item.summary;
  return "";
}

// Prefer the actual page opened for review. If there is none, guess the
// origin from mentions in the thread. Weft's own address isn't the card's app.
export function lastLocalUrl(items: ThreadItem[]): string | undefined {
  const self = typeof window === "undefined" ? "" : window.location.origin.replace("localhost", "127.0.0.1");
  const opened = openedLocalPage(items, self);
  if (opened) return opened;

  const counts = new Map<string, number>();
  for (const item of items) {
    const text = mentions(item);
    for (const origin of text.match(LOCAL_URL) ?? []) counts.set(origin, (counts.get(origin) ?? 0) + 1);
  }
  let best: string | undefined;
  for (const [origin, n] of counts) {
    if (origin.replace("localhost", "127.0.0.1") === self) continue;
    if (!best || n >= (counts.get(best) ?? 0)) best = origin;
  }
  return best && `${best}/`;
}
