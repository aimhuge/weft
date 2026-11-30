import type { SupabaseClient } from "@supabase/supabase-js";

// Each worker's note, read from its own row (cloud_workers.update_note: an update it's holding and which card holds it,
// or its browser running without its sandbox). Only a line under a name or a thread, so a failed read leaves the notes
// off rather than the list. Read by the Workers list (lib/device-registry.ts) and the worker board (lib/worker-board.ts).
export async function workerNotes(client: SupabaseClient, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const { data } = (await client.from("cloud_workers").select("id, update_note").in("id", ids)) as { data: { id: string; update_note: string | null }[] | null };
  return new Map((data ?? []).flatMap((w) => (w.update_note ? [[w.id, w.update_note] as const] : [])));
}

// The part of a note that says an update is held (lib/worker-update-loop.ts holdNote), for a thread to show: the rest
// (its browser's sandbox) belongs on the Workers list, not under every card. Null when nothing is held.
export function heldUpdateLine(note: string | undefined | null): string | null {
  const at = note?.indexOf("Update to ") ?? -1;
  if (!note || at === -1 || !note.includes(" is waiting for ", at)) return null;
  const rest = note.slice(at);
  // holdNote ends its line with "after." when only asking cards hold it, else with the first full stop after the names.
  const end = rest.includes(" asks again after.") ? rest.indexOf(" asks again after.") + " asks again after.".length : rest.search(/\.(\s|$)/) + 1;
  return end > 0 ? rest.slice(0, end) : rest;
}
