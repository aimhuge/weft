// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useOpenList } from "./open-list";

// One open list at a time: opening a second menu closes the first, the way a native <select>
// behaves. Two open model lists overlapped each other over the page.

describe("useOpenList", () => {
  it("opens and closes the list it owns", () => {
    const { result } = renderHook(() => useOpenList("one"));
    expect(result.current[0]).toBe(false);
    act(() => result.current[1](true));
    expect(result.current[0]).toBe(true);
    act(() => result.current[1](false));
    expect(result.current[0]).toBe(false);
  });

  it("closes the first list when a second one opens", () => {
    const first = renderHook(() => useOpenList("first"));
    const second = renderHook(() => useOpenList("second"));
    act(() => first.result.current[1](true));
    expect(first.result.current[0]).toBe(true);
    act(() => second.result.current[1](true));
    expect(second.result.current[0]).toBe(true);
    expect(first.result.current[0]).toBe(false);
  });

  it("closes a list that goes away while it is the open one", () => {
    const first = renderHook(() => useOpenList("first"));
    act(() => first.result.current[1](true));
    first.unmount();
    // The registry is free again, so the next menu opens on its own.
    const second = renderHook(() => useOpenList("second"));
    act(() => second.result.current[1](true));
    expect(second.result.current[0]).toBe(true);
  });

  it("keeps the setter's identity, so it can sit in a dependency list", () => {
    const { result, rerender } = renderHook(() => useOpenList("one"));
    const before = result.current[1];
    rerender();
    expect(result.current[1]).toBe(before);
  });
});
