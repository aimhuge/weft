// @vitest-environment jsdom
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const settings = vi.hoisted(() => vi.fn());
vi.mock("./client", () => ({ api: { settings } }));
import { useSearchVaults } from "./use-search-vaults";

afterEach(() => {
  delete (window as { weft?: unknown }).weft;
  settings.mockReset();
});

const vaults = [{ id: "github:o/web" }];

describe("useSearchVaults", () => {
  it("reads the board's vaults once, the first time the box is used", async () => {
    const overview = vi.fn(() => Promise.resolve({ vaults, unlocked: false }));
    (window as { weft?: unknown }).weft = { vault: { overview } };
    settings.mockResolvedValue({ projects: [{ path: "/dev/web" }] });
    const { result, rerender } = renderHook(({ on }) => useSearchVaults(on), { initialProps: { on: false } });
    expect(settings).not.toHaveBeenCalled();
    rerender({ on: true });
    await waitFor(() => expect(result.current).toEqual(vaults));
    expect(overview).toHaveBeenCalledWith(["/dev/web"]);
    rerender({ on: false });
    rerender({ on: true });
    expect(settings).toHaveBeenCalledTimes(1);
  });

  it("finds no vault off the desktop app or when the read fails", async () => {
    const { result } = renderHook(() => useSearchVaults(true));
    expect(result.current).toEqual([]);
    expect(settings).not.toHaveBeenCalled();
    (window as { weft?: unknown }).weft = { vault: { overview: vi.fn() } };
    settings.mockRejectedValue(new Error("down"));
    const second = renderHook(() => useSearchVaults(true));
    await waitFor(() => expect(settings).toHaveBeenCalled());
    expect(second.result.current).toEqual([]);
  });
});
