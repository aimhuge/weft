// The boards' fallback read after failures (lib/poll-backoff.ts): doubling from the normal pace, capped at an hour.
import { describe, expect, it } from "vitest";
import { POLL_BACKOFF_MAX_MS, pollBackoff } from "./poll-backoff";

describe("pollBackoff", () => {
  it("keeps the normal pace when the last read worked", () => {
    expect(pollBackoff(0, 600_000)).toBe(600_000);
    expect(pollBackoff(-1, 600_000)).toBe(600_000);
  });

  it("doubles with each failure in a row", () => {
    expect(pollBackoff(1, 600_000)).toBe(1_200_000);
    expect(pollBackoff(2, 600_000)).toBe(2_400_000);
  });

  it("stops at the cap", () => {
    expect(pollBackoff(3, 600_000)).toBe(POLL_BACKOFF_MAX_MS);
    expect(pollBackoff(40, 600_000)).toBe(POLL_BACKOFF_MAX_MS);
  });

  it("never slows a pace that's already past the cap", () => {
    expect(pollBackoff(2, 2 * POLL_BACKOFF_MAX_MS)).toBe(2 * POLL_BACKOFF_MAX_MS);
  });
});
