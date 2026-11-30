// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { modelGroups } from "@/lib/model-options";
import { FloatingHostContext } from "@/lib/floating-host";
import ModelTypeahead from "./ModelTypeahead";
import "./test-utils";

// The model picker's own behaviour: the list opens, a pick closes it, and a pick inside a <label>
// doesn't reopen it (a label focuses its input, which opened the list again right after a pick).
//
// The rows come from lib/model-options.ts, so the groups here are the real ones.

const groups = modelGroups();

describe("ModelTypeahead", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("doesn't take the focus back from where you went after a quick pick", () => {
    // Opening focuses the field a frame later. A pick and a click into the message box inside that frame
    // used to have the frame pull the focus back, so what you typed next went into the model field (CI caught it).
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      frames[id - 1] = () => {};
    });
    render(
      <>
        <ModelTypeahead value="" groups={groups} onChange={() => {}} label="Model" />
        <textarea aria-label="Message" />
      </>,
    );
    fireEvent.focus(screen.getByRole("combobox", { name: "Model" }));
    fireEvent.click(screen.getByRole("option", { name: /Fable 5\.1/ }));
    const box = screen.getByRole("textbox", { name: "Message" });
    box.focus();
    for (const frame of frames) frame(0);
    expect(document.activeElement).toBe(box);
  });

  it("opens the list and picks a model, closing the list", async () => {
    const onChange = vi.fn();
    render(<ModelTypeahead value="" groups={groups} onChange={onChange} label="Model" />);
    const field = screen.getByRole("combobox", { name: "Model" });
    await userEvent.click(field);
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("option", { name: /Fable 5\.1/ }));
    expect(onChange).toHaveBeenCalledWith("claude-fable-5-1");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("stays closed after a pick when the field sits inside a label", async () => {
    // A click inside a <label> focuses the label's input, which reopens the list right after the
    // pick — the field was left open every time, which is what the card asked us to fix.
    const onChange = vi.fn();
    render(
      <label>
        Model
        <ModelTypeahead value="" groups={groups} onChange={onChange} label="Model" />
      </label>,
    );
    await userEvent.click(screen.getByRole("combobox", { name: "Model" }));
    await userEvent.click(screen.getByRole("option", { name: /Fable 5\.1/ }));
    expect(onChange).toHaveBeenCalledWith("claude-fable-5-1");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("finds a model by its id, which is how it is written in a card's header", async () => {
    render(<ModelTypeahead value="" groups={groups} onChange={vi.fn()} label="Model" />);
    const field = screen.getByRole("combobox", { name: "Model" });
    await userEvent.click(field);
    await userEvent.type(field, "opus-4.8");
    expect(screen.getByRole("option", { name: /Opus 4\.8/ })).toBeInTheDocument();
  });

  it("says so when nothing matches", async () => {
    render(<ModelTypeahead value="" groups={groups} onChange={vi.fn()} label="Model" />);
    const field = screen.getByRole("combobox", { name: "Model" });
    await userEvent.click(field);
    await userEvent.type(field, "zzzz");
    expect(screen.getByText(/No model matches/)).toBeInTheDocument();
  });

  it("closes the other list when a second one opens", async () => {
    // Two open lists overlapped each other over the page. A native <select> can't do that.
    render(
      <>
        <ModelTypeahead value="" groups={groups} onChange={vi.fn()} label="First" />
        <ModelTypeahead value="" groups={groups} onChange={vi.fn()} label="Second" />
      </>,
    );
    await userEvent.click(screen.getByRole("combobox", { name: "First" }));
    expect(screen.getAllByRole("listbox")).toHaveLength(1);
    await userEvent.click(screen.getByRole("combobox", { name: "Second" }));
    expect(screen.getAllByRole("listbox")).toHaveLength(1);
    expect(screen.getByRole("listbox", { name: "Second" })).toBeInTheDocument();
  });

  it("draws its list into the floating host, so a blurred ancestor can't move it", async () => {
    // A list inside a backdrop-filter card is placed against the card, not the window, and lands
    // far from its field. It draws itself into the host instead (lib/floating-host.ts).
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(
      <FloatingHostContext.Provider value={host}>
        <ModelTypeahead value="" groups={groups} onChange={vi.fn()} label="Model" />
      </FloatingHostContext.Provider>,
    );
    await userEvent.click(screen.getByRole("combobox", { name: "Model" }));
    expect(host.querySelector('[role="listbox"]')).not.toBeNull();
    expect(host.contains(screen.getByRole("listbox"))).toBe(true);
    host.remove();
  });

  it("closes when you click away from it, even where an ancestor stops the click", async () => {
    // A Settings card stops a mousedown in its own handler, so a bubble-phase listener on the
    // document never sees the click — and the list stayed open when you clicked away from it.
    render(
      <div onMouseDown={(e) => e.stopPropagation()}>
        <ModelTypeahead value="" groups={groups} onChange={vi.fn()} label="Model" />
        <button type="button">Elsewhere</button>
      </div>,
    );
    await userEvent.click(screen.getByRole("combobox", { name: "Model" }));
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Elsewhere" }));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});
