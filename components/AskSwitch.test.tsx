// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskSwitch } from "./AskSwitch";
import { NewCardDialogFooter } from "./NewCardDialogFooter";

afterEach(cleanup);

const START = { label: "Start now", key: "⌘" };

function footer(on: boolean, onSet = vi.fn()) {
  render(<NewCardDialogFooter error={null} alsoHere={[]} started={null} busy={false} startBtn={START} ask={{ on, onSet }} onSubmit={vi.fn()} />);
  return onSet;
}

describe("AskSwitch", () => {
  it("is a switch that flips on a click", async () => {
    const onSet = vi.fn();
    render(<AskSwitch on={false} onSet={onSet} />);
    const sw = screen.getByRole("switch", { name: "Ask" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(sw);
    expect(onSet).toHaveBeenCalledWith(true);
  });
});

describe("the New thread footer's Ask switch", () => {
  it("off: Start now and Add to backlog, as before", () => {
    footer(false);
    expect(screen.getByRole("button", { name: /Start now/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Add to backlog/ })).toBeTruthy();
  });

  it("on: the start button reads Ask, and Backlog steps aside", () => {
    footer(true);
    expect(screen.getByRole("switch", { name: "Ask" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("button", { name: /^Ask/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Add to backlog/ })).toBeNull();
  });
});
