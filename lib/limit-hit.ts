import type { Card } from "./types";

// Whether a card is really at its plan's limit right now.
//
// A card is flagged when a turn comes back with a spent-plan message, and it stays flagged until
// something clears it: a backend switch (lib/backend-switch.ts), the plan's window resetting
// (lib/limit-resume.ts), or a plan upgrade. None of those are guaranteed to happen — a hit whose
// window Weft could not date, on a plan that later changed, left the card parked forever, showing
// "hit its limit" against an account with hours of room left.
//
// So a hit is read with an expiry: it stands until the window it names resets, and no longer. A
// hit Weft could not date is held for the longest window Weft knows about (the weekly one), which
// is the longest a plan limit can plausibly last.

// The longest a plan limit lasts: the weekly window. A hit older than this is stale whatever it
// named, so the card is free to run again.
export const MAX_HIT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// How long a hit with no known reset is held. The 5-hour window is the one a provider usually
// names, so it's the shortest time Weft is sure about.
export const DEFAULT_HIT_AGE_MS = 5 * 60 * 60 * 1000;

// The card's own reading of when its window resets, if it has one.
function resetsAt(card: Pick<Card, "stats">): number | undefined {
  const seven = card.stats?.sevenDay?.resetsAt;
  const five = card.stats?.fiveHour?.resetsAt;
  // The weekly window resets last, so it decides how long the hit stands.
  const windows = [seven, five].filter((r): r is number => typeof r === "number");
  return windows.length ? Math.max(...windows) : undefined;
}

/**
 * Whether the card is at its plan's limit right now.
 *
 * A hit with no timestamp (a card flagged before this was recorded) is taken at face value: it has
 * no age to judge it by, and guessing would free a card that really is parked.
 */
export function isLimitHit(card: Pick<Card, "rateLimitHit" | "rateLimitHitAt" | "stats">, now = Date.now()): boolean {
  if (!card.rateLimitHit) return false;
  if (card.rateLimitHitAt === undefined) return true;
  // The window it named resets first: after that the card can run, whether or not the hit is old.
  const reset = resetsAt(card);
  if (reset !== undefined && reset * 1000 <= now) return false;
  // Otherwise the hit stands until the longest window it could have named has passed.
  const age = now - card.rateLimitHitAt;
  return age < (reset !== undefined ? MAX_HIT_AGE_MS : DEFAULT_HIT_AGE_MS);
}
