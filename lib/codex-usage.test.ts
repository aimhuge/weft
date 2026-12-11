import { describe, expect, it } from "vitest";
import { codexLimits } from "./codex-usage";

// Codex reports a plan's windows by how long they run, not by which slot they arrive in. A plan
// with only a weekly window puts it in `primary` and leaves `secondary` null — reading by slot
// dropped it, and the strip showed no Codex line at all, which reads as "Weft knows nothing" next
// to a card claiming the account was at its limit.

describe("codexLimits", () => {
  it("reads a weekly-only plan out of the primary slot", () => {
    const limits = codexLimits({ primary: { usedPercent: 1, windowDurationMins: 10_080, resetsAt: 1_796_815_222 } });
    expect(limits.sevenDay).toEqual({ used: 1, resetsAt: 1_796_815_222 });
    expect(limits.fiveHour).toBeUndefined();
  });

  it("reads a 5-hour-only plan out of the primary slot", () => {
    const limits = codexLimits({ primary: { usedPercent: 40, windowDurationMins: 300 } });
    expect(limits.fiveHour).toEqual({ used: 40 });
    expect(limits.sevenDay).toBeUndefined();
  });

  it("reads both windows of a plan that has them", () => {
    const limits = codexLimits({
      primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1_700_000_000 },
      secondary: { usedPercent: 80, windowDurationMins: 10_080 },
    });
    expect(limits.fiveHour).toEqual({ used: 12, resetsAt: 1_700_000_000 });
    expect(limits.sevenDay).toEqual({ used: 80 });
  });

  it("reads the windows whichever slot they arrived in", () => {
    // The 5-hour window in the secondary slot: a shape the old slot-based reading got wrong.
    const limits = codexLimits({
      primary: { usedPercent: 80, windowDurationMins: 10_080 },
      secondary: { usedPercent: 12, windowDurationMins: 300 },
    });
    expect(limits.fiveHour).toEqual({ used: 12 });
    expect(limits.sevenDay).toEqual({ used: 80 });
  });

  it("leaves out a window of a length Weft doesn't know", () => {
    const limits = codexLimits({ primary: { usedPercent: 50, windowDurationMins: 60 } });
    expect(limits.fiveHour).toBeUndefined();
    expect(limits.sevenDay).toBeUndefined();
  });

  it("ignores a window with no usable reading", () => {
    expect(codexLimits({ primary: { windowDurationMins: 300 } }).fiveHour).toBeUndefined();
    expect(codexLimits({ primary: { usedPercent: -1, windowDurationMins: 300 } }).fiveHour).toBeUndefined();
  });

  it("leaves out a window that says nothing about its length", () => {
    // No windowDurationMins: Weft can't tell which window it is, so it doesn't guess.
    expect(codexLimits({ primary: { usedPercent: 90 } }).fiveHour).toBeUndefined();
    expect(codexLimits({ primary: { usedPercent: 90 } }).sevenDay).toBeUndefined();
  });

  it("reads nothing out of an empty snapshot", () => {
    expect(codexLimits(undefined)).toEqual({});
    expect(codexLimits({})).toEqual({});
    expect(codexLimits({ primary: null, secondary: null })).toEqual({});
  });
});
