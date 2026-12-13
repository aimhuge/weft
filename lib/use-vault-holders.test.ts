// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useVaultHolders } from "./use-vault-holders";
import type { VaultBridge } from "./vault-view";

const one = [{ id: "d", name: "m1mini", platform: null, person: "", mine: true, state: "has" as const, at: null, grantedBy: null }];

describe("useVaultHolders", () => {
  it("reads who has the vault, and again on reload", async () => {
    const holders = vi.fn(() => Promise.resolve(one));
    const bridge = { holders } as unknown as VaultBridge;
    const { result } = renderHook(() => useVaultHolders(bridge, "v1"));
    await waitFor(() => expect(result.current.holders).toEqual(one));
    act(() => result.current.reload());
    await waitFor(() => expect(holders).toHaveBeenCalledTimes(2));
    expect(holders).toHaveBeenCalledWith("v1");
  });

  it("is null without a vault, an older shell, or when the read fails", async () => {
    expect(renderHook(() => useVaultHolders(null, "v1")).result.current.holders).toBeNull();
    const holders = vi.fn(() => Promise.reject(new Error("offline")));
    expect(renderHook(() => useVaultHolders({ holders } as unknown as VaultBridge, undefined)).result.current.holders).toBeNull();
    expect(holders).not.toHaveBeenCalled();
    const failing = renderHook(() => useVaultHolders({ holders } as unknown as VaultBridge, "v1"));
    await waitFor(() => expect(holders).toHaveBeenCalled());
    expect(failing.result.current.holders).toBeNull();
  });

  it("drops an answer that lands after unmount", async () => {
    let answer: (v: typeof one) => void = () => undefined;
    const holders = vi.fn(() => new Promise<typeof one>((r) => (answer = r)));
    const { unmount } = renderHook(() => useVaultHolders({ holders } as unknown as VaultBridge, "v1"));
    unmount();
    await act(() => {
      answer(one);
      return Promise.resolve();
    });
    expect(holders).toHaveBeenCalledTimes(1);
  });
});
