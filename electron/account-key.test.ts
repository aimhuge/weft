import { describe, expect, it, vi } from "vitest";
import type { execFile } from "node:child_process";
import { createKeychain } from "./account-key.cjs";

function helper(responses: object[]) {
  const run = vi.fn((_file: string, _args: string[], _options: unknown, callback: (err: Error | null, stdout: string) => void) => {
    callback(null, JSON.stringify(responses.shift()));
  });
  return { run, api: createKeychain({ file: crypto.randomUUID(), platform: "darwin", run: run as unknown as typeof execFile }) };
}

describe("account Keychain helper", () => {
  it("requires the protected protocol and caches the probe", async () => {
    const old = helper([{ ok: true }]);
    expect(await old.api.available()).toBe(false);
    const modern = helper([{ ok: true, version: 2 }]);
    expect(await modern.api.available()).toBe(true);
    expect(await modern.api.available()).toBe(true);
    expect(modern.run).toHaveBeenCalledTimes(1);
  });

  it("distinguishes cancellation from a failed or malformed secret read", async () => {
    const { api } = helper([{ declined: true }, { error: "Access denied" }, {}]);
    expect(await api.get("uid", "pub")).toEqual({ declined: true });
    await expect(api.get("uid", "pub")).rejects.toThrow("Access denied");
    await expect(api.get("uid", "pub")).rejects.toThrow("could not be unlocked");
  });
});
