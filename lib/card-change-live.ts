// A card or worker change, heard the moment it's written: this Mac's server subscribes to cloud_cards and cloud_workers
// over Realtime with the account's own session (RLS hands it only the workspace's rows), and tells the boards through
// the event stream (`cards_changed`). A burst of writes goes out as one event (DEBOUNCE_MS). The boards then read what
// changed since their last read, as they always did: the event only says "read now". Nothing here carries a row.
//
// One subscription per workspace, shared by the team board and the worker board. A channel that fails is tried again
// on the next read after RETRY_MS, so the boards' slow fallback read (lib/use-team-board.ts, lib/use-worker-board.ts)
// is also what brings a dropped subscription back.
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { publish } from "./bus";
import { globalSingleton } from "./global-singleton";

export const DEBOUNCE_MS = 300;
export const RETRY_MS = 5 * 60_000;

const FAILED = new Set(["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"]);

interface Watch {
  channel: RealtimeChannel | null;
  retryAt: number;
  timer: ReturnType<typeof setTimeout> | null;
}

const watches = () => globalSingleton<Map<string, Watch>>("__weftCardChangeLive", () => new Map());

// Subscribes to the workspace's card and worker rows, once. A no-op while the channel is up or a failed one waits out
// RETRY_MS. A database or client without Realtime leaves the boards on their fallback read, as before.
export function watchCardChanges(client: SupabaseClient, org: string, now = Date.now()): void {
  const all = watches();
  const hit = all.get(org);
  if (hit && (hit.channel || now < hit.retryAt)) return;
  const watch: Watch = hit ?? { channel: null, retryAt: 0, timer: null };
  all.set(org, watch);
  try {
    const changed = () => {
      if (watch.timer) return;
      watch.timer = setTimeout(() => {
        watch.timer = null;
        publish({ type: "cards_changed" });
      }, DEBOUNCE_MS);
    };
    const channel = client
      .channel(`cards-${org}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "cloud_cards", filter: `org_id=eq.${org}` }, changed)
      .on("postgres_changes", { event: "*", schema: "public", table: "cloud_workers", filter: `org_id=eq.${org}` }, changed)
      .subscribe((status: string) => {
        if (watch.channel !== channel) return;
        // Up (the first time, or back after a drop): read once more, in case a change landed while it was down.
        if (status === "SUBSCRIBED") changed();
        if (!FAILED.has(status)) return;
        watch.channel = null;
        watch.retryAt = Date.now() + RETRY_MS;
        void client.removeChannel(channel).catch(() => {});
      });
    watch.channel = channel;
  } catch {
    // No Realtime on this client: the boards' fallback read carries them.
  }
}

// The same for each of several workspaces (the team board's), one subscription apiece.
export function watchCardChangesFor(client: SupabaseClient, orgs: Iterable<string>, now = Date.now()): void {
  for (const org of orgs) watchCardChanges(client, org, now);
}
