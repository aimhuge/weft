// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import "../test-utils";
import WorkspaceDemo from "./WorkspaceDemo";

const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

describe("WorkspaceDemo", () => {
  it("preserves edits when applying the suggestion, saving the mini app and reopening from another card", () => {
    render(<WorkspaceDemo />);
    const draft = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Launch post draft" });
    fireEvent.change(draft, { target: { value: draft.value + " My extra sentence." } });
    click("Apply suggestion");
    expect(draft.value).toMatch(/^I had six CLIs open.*My extra sentence\.$/);
    click("Save as mini app");
    expect(screen.queryByRole("textbox")).toBeNull();
    click("Build");
    click("Open saved editor");
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe(draft.value);
  });

  it("retains a research follow-up and checked prototype items across example switches", () => {
    render(<WorkspaceDemo />);
    click("Research");
    expect(screen.getByRole("img", { name: /Hubble’s visible-light/ })).toBeVisible();
    expect(screen.queryByRole("img", { name: /Webb’s near-infrared/ })).toBeNull();
    click("Compare with Webb");
    expect(screen.getByRole("img", { name: /Webb’s near-infrared/ })).toBeVisible();
    expect(screen.getByRole("link", { name: /J. DePasquale/ })).toHaveAttribute("href", "https://esawebb.org/images/weic2216a/");
    click("Build");
    fireEvent.click(screen.getByRole("checkbox", { name: "Open on the board" }));
    expect(screen.getByRole("status")).toHaveTextContent("1 of 3");
    click("Research");
    expect(screen.getByRole("link", { name: /J. DePasquale/ })).toBeVisible();
    click("Build");
    expect(screen.getByRole("checkbox", { name: "Open on the board" })).toBeChecked();
  });
});
