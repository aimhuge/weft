// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import EdgeReveal from "./EdgeReveal";

const state = (c: HTMLElement) => c.querySelector("[data-edge-reveal]")?.getAttribute("data-edge-reveal");
const box = (c: HTMLElement) => c.querySelector<HTMLElement>("[data-edge-reveal]")!;

describe("EdgeReveal", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("starts folded to a thin strip but keeps its content mounted", () => {
    const { container } = render(<EdgeReveal width={72}><button>mini</button></EdgeReveal>);
    expect(state(container)).toBe("folded");
    expect(box(container).style.width).toBe("8px");
    expect(screen.getByText("mini")).toBeTruthy();
  });

  it("opens on pointer enter and folds shortly after it leaves", () => {
    vi.useFakeTimers();
    const { container } = render(<EdgeReveal width={72}>x</EdgeReveal>);
    fireEvent.pointerEnter(box(container));
    expect(box(container).style.width).toBe("72px");
    fireEvent.pointerLeave(box(container));
    expect(state(container)).toBe("open");
    act(() => void vi.advanceTimersByTime(300));
    expect(state(container)).toBe("folded");
  });

  it("stays open while focus is inside and folds on blur", () => {
    const { container } = render(<EdgeReveal width={72}><button>mini</button></EdgeReveal>);
    fireEvent.focus(screen.getByText("mini"));
    expect(state(container)).toBe("open");
    fireEvent.blur(screen.getByText("mini"), { relatedTarget: null });
    expect(state(container)).toBe("folded");
  });

  it("pins open from the edge handle (keyboard or tap) and lets go on a second press", async () => {
    const { container } = render(<EdgeReveal width={72}>x</EdgeReveal>);
    await userEvent.click(screen.getByRole("button", { name: "Keep the history rail open" }));
    await userEvent.unhover(box(container));
    await new Promise((r) => setTimeout(r, 300));
    expect(state(container)).toBe("open");
    await userEvent.click(screen.getByRole("button", { name: "Let the history rail fold away" }));
    await userEvent.unhover(box(container));
    screen.getByRole("button", { name: "Keep the history rail open" }).blur();
    await vi.waitFor(() => expect(state(container)).toBe("folded"));
  });
});
