import { describe, expect, it } from "vitest";
import { DEFAULT_HIT_AGE_MS, MAX_HIT_AGE_MS, isLimitHit } from "./limit-hit";

const NOW = 1_700_000_000_000;

describe("isLimitHit", () => {
  it("is false for a card that was never flagged", () => {
    expect(isLimitHit({ rateLimitHit: false, rateLimitHitAt: NOW }, NOW)).toBe(false);
    expect(isLimitHit({}, NOW)).toBe(false);
  });

  it("is true for a fresh hit", () => {
    expect(isLimitHit({ rateLimitHit: true, rateLimitHitAt: NOW - 60_000 }, NOW)).toBe(true);
  });

  it("is true for a hit Weft could not date", () => {
    // A card flagged before the timestamp existed: taken at face value, so a card really parked
    // is never freed on a guess.
    expect(isLimitHit({ rateLimitHit: true }, NOW)).toBe(true);
  });

  it("is false once the window it named has reset", () => {
    const card = {
      rateLimitHit: true,
      rateLimitHitAt: NOW - 6 * 60 * 60 * 1000,
      stats: { fiveHour: { used: 100, resetsAt: NOW / 1000 - 60 } },
    };
    expect(isLimitHit(card, NOW)).toBe(false);
  });

  it("is true while the window it named is still spent", () => {
    const card = {
      rateLimitHit: true,
      rateLimitHitAt: NOW - 60_000,
      stats: { fiveHour: { used: 100, resetsAt: NOW / 1000 + 3600 } },
    };
    expect(isLimitHit(card, NOW)).toBe(true);
  });

  it("holds a hit until the longest window it could have named has passed", () => {
    // The weekly window decides: a hit that named the 5-hour one is still standing after 6 hours
    // if the card's own stats still show a weekly window ahead.
    const card = {
      rateLimitHit: true,
      rateLimitHitAt: NOW - 6 * 60 * 60 * 1000,
      stats: { fiveHour: { used: 100, resetsAt: NOW / 1000 + 3600 }, sevenDay: { used: 100, resetsAt: NOW / 1000 + 86_400 } },
    };
    expect(isLimitHit(card, NOW)).toBe(true);
  });

  it("expires an undated-window hit after the default age", () => {
    expect(isLimitHit({ rateLimitHit: true, rateLimitHitAt: NOW - DEFAULT_HIT_AGE_MS - 1 }, NOW)).toBe(false);
    expect(isLimitHit({ rateLimitHit: true, rateLimitHitAt: NOW - DEFAULT_HIT_AGE_MS + 1 }, NOW)).toBe(true);
  });

  it("expires a hit older than the longest window a plan limit can last", () => {
    const card = {
      rateLimitHit: true,
      rateLimitHitAt: NOW - MAX_HIT_AGE_MS - 1,
      stats: { fiveHour: { used: 100, resetsAt: NOW / 1000 + 86_400 } },
    };
    expect(isLimitHit(card, NOW)).toBe(false);
  });
});
