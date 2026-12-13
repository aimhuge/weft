// How long a board's fallback read waits after failed reads (lib/use-team-board.ts, lib/use-worker-board.ts): its normal
// pace, doubled for each failure in a row, capped at POLL_BACKOFF_MAX_MS. A refused read (a spent Supabase quota answers
// 402, and the change events stop with it) then costs a request an hour, not one every few minutes. `failures` counts the
// failed reads in a row; 0 means the last one worked and the normal pace applies.
export const POLL_BACKOFF_MAX_MS = 60 * 60_000;

export function pollBackoff(failures: number, baseMs: number): number {
  if (failures <= 0) return baseMs;
  return Math.min(baseMs * 2 ** failures, Math.max(baseMs, POLL_BACKOFF_MAX_MS));
}
