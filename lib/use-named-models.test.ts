// @vitest-environment happy-dom
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { adoptCodexModels } from "./codex-live";
import { MODELS } from "./new-thread";
import { MODELS_REFRESH_MS, loadNamedModels, resetNamedModels, useAgyModels, useCodexModels, useNamedModels } from "./use-named-models";

const NAMED = [
  { id: "gpt-5", name: "The one I like" },
  { id: "claude-sonnet-4-5", name: "Sonnet" },
];

function respond(body: unknown, ok = true) {
  return vi.fn(() => Promise.resolve({ ok, json: () => Promise.resolve(body) } as Response));
}

beforeEach(() => {
  resetNamedModels();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  adoptCodexModels([]);
});

describe("useNamedModels", () => {
  it("reads the named models from /api/settings with the board's token", async () => {
    const fetch = respond({ gooseNamedModels: NAMED });
    vi.stubGlobal("fetch", fetch);
    const { result } = renderHook(() => useNamedModels());
    await waitFor(() => expect(result.current).toEqual(NAMED));
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/settings");
    expect(new Headers(init.headers).get("x-weft-token")).toBe("1");
  });

  it("asks only once, however many hooks are on screen", async () => {
    const fetch = respond({ gooseNamedModels: NAMED });
    vi.stubGlobal("fetch", fetch);
    renderHook(() => useNamedModels());
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    renderHook(() => useNamedModels());
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("shows no names where the route refuses or fails", async () => {
    const refused = respond({}, false);
    vi.stubGlobal("fetch", refused);
    const { result } = renderHook(() => useNamedModels());
    await waitFor(() => expect(refused).toHaveBeenCalled());
    expect(result.current).toEqual([]);

    resetNamedModels();
    const broken = vi.fn(() => Promise.reject(new Error("offline")));
    vi.stubGlobal("fetch", broken);
    const again = renderHook(() => useNamedModels());
    await waitFor(() => expect(broken).toHaveBeenCalled());
    expect(again.result.current).toEqual([]);
  });

  it("shows no names when the settings carry none", async () => {
    vi.stubGlobal("fetch", respond({ threadPrompt: "be nice" }));
    const { result } = renderHook(() => useNamedModels());
    await waitFor(() => expect(result.current).toEqual([]));
  });
});

describe("loadNamedModels", () => {
  it("publishes what the route sent, and the listeners hear it", async () => {
    const fetch = respond({ gooseNamedModels: NAMED });
    vi.stubGlobal("fetch", fetch);
    const { result } = renderHook(() => useNamedModels());
    await waitFor(() => expect(result.current).toEqual(NAMED));
    // A second load replaces the names.
    fetch.mockImplementation(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ gooseNamedModels: [] }) } as Response));
    await loadNamedModels();
    await waitFor(() => expect(result.current).toEqual([]));
  });
});

describe("useAgyModels", () => {
  const AGY = [{ id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6 (Thinking)" }];

  it("reads the models agy offered this account from /api/settings", async () => {
    vi.stubGlobal("fetch", respond({ antigravityModels: AGY }));
    const { result } = renderHook(() => useAgyModels());
    await waitFor(() => expect(result.current).toEqual(AGY));
  });

  it("is empty when the settings carry none, and after a reset", async () => {
    vi.stubGlobal("fetch", respond({ antigravityModels: AGY }));
    await loadNamedModels();
    resetNamedModels();
    vi.stubGlobal("fetch", respond({}));
    const { result } = renderHook(() => useAgyModels());
    await waitFor(() => expect(result.current).toEqual([]));
  });
});

describe("useCodexModels", () => {
  it("folds what Codex last listed into the Codex rows", async () => {
    vi.stubGlobal("fetch", respond({ codexModels: [{ id: "gpt-7-nova", label: "GPT-7 Nova" }] }));
    const { result } = renderHook(() => useCodexModels());
    await waitFor(() => expect(result.current.map((m) => m.id)).toContain("gpt-7-nova"));
    expect(MODELS.codex.some((m) => m.id === "gpt-7-nova")).toBe(true);
  });

  it("ignores a codexModels that isn't a list of models", async () => {
    vi.stubGlobal("fetch", respond({ codexModels: "nope" }));
    const before = MODELS.codex.slice();
    renderHook(() => useCodexModels());
    await waitFor(() => expect(MODELS.codex).toEqual(before));
  });

  it("asks again when the window comes back, at most once a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const fetch = respond({ codexModels: [] });
    vi.stubGlobal("fetch", fetch);
    const { result } = renderHook(() => useCodexModels());
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    act(() => { window.dispatchEvent(new Event("focus")); });
    expect(fetch).toHaveBeenCalledTimes(1);
    fetch.mockImplementation(() => Promise.resolve({ ok: true, json: () => Promise.resolve({ codexModels: [{ id: "gpt-7-nova", label: "GPT-7 Nova" }] }) } as Response));
    vi.setSystemTime(Date.now() + MODELS_REFRESH_MS);
    act(() => { window.dispatchEvent(new Event("focus")); });
    await waitFor(() => expect(result.current.map((m) => m.id)).toContain("gpt-7-nova"));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("stops listening for focus once no menu is on screen", () => {
    vi.stubGlobal("fetch", respond({}));
    const remove = vi.spyOn(window, "removeEventListener");
    const { unmount } = renderHook(() => useCodexModels());
    unmount();
    expect(remove).toHaveBeenCalledWith("focus", expect.any(Function));
  });
});
