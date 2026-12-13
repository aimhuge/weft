import { describe, expect, it, vi } from "vitest";
import { singleFlight } from "./single-flight";

describe("singleFlight", () => {
  it("shares one call among askers while it runs, then starts afresh", async () => {
    let n = 0;
    const run = vi.fn(() => Promise.resolve(++n));
    const ask = singleFlight(run);
    const [a, b] = await Promise.all([ask(), ask()]);
    expect([a, b]).toEqual([1, 1]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(await ask()).toBe(2);
  });

  it("lets a failed call be asked again", async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce("ok");
    const ask = singleFlight(run);
    await expect(ask()).rejects.toThrow("down");
    expect(await ask()).toBe("ok");
  });
});
