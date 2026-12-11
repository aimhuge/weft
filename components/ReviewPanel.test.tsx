// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeCard } from "./test-utils";
import ReviewPanel from "./ReviewPanel";

const stop = vi.hoisted(() => vi.fn<() => Promise<void>>());
const unschedule = vi.hoisted(() => vi.fn(() => Promise.resolve({})));
vi.mock("@/lib/client", () => ({ api: { devAction: vi.fn(() => Promise.resolve({ status: {} })), unschedule, stop } }));
vi.mock("./Composer", () => import("./composer-mock"));

const review = { steps: [{ title: "First", look: "a" }, { title: "Second", look: "b" }] };
const card = makeCard({ id: "c1", review });

function setup() {
  const onSend = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
  const view = render(<ReviewPanel card={card} items={[]} onSend={onSend} />);
  return { onSend, view };
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe("ReviewPanel feedback draft", () => {
  it("keeps what was typed when the card is closed and reopened", async () => {
    const first = setup();
    await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "half a thought");
    first.view.unmount();
    setup();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("half a thought");
    expect(screen.getByRole("button", { name: "Send feedback" })).toBeEnabled();
  });

  it("keeps a separate draft per step", async () => {
    setup();
    const box = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(box, "one");
    await userEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(box).toHaveValue("");
    await userEvent.type(box, "two");
    await userEvent.click(screen.getByRole("button", { name: "Previous step" }));
    expect(box).toHaveValue("one");
  });

  it("drops the draft once the feedback is sent", async () => {
    const { onSend } = setup();
    await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "broken{Enter}");
    expect(onSend).toHaveBeenCalled();
    expect(localStorage.getItem("weft.review.c1.0")).toBeNull();
  });

  it("brings what was typed in the reply box along when the tour takes its place", () => {
    localStorage.setItem("weft.reply.c1", "wehn i hold cmd");
    setup();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("wehn i hold cmd");
    expect(localStorage.getItem("weft.reply.c1")).toBeNull();
    expect(localStorage.getItem("weft.review.c1.0")).toBe("wehn i hold cmd");
    expect(screen.getByRole("button", { name: "Send feedback" })).toBeEnabled();
  });

  it("adds the reply box's text after feedback already written for the step", () => {
    localStorage.setItem("weft.review.c1.0", "earlier note");
    localStorage.setItem("weft.reply.c1", "new thought");
    setup();
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("earlier note\n\nnew thought");
  });

  // The reply box writes its last keystrokes as it unmounts, in the same commit the tour mounts in.
  it("picks up keystrokes the reply box writes while it unmounts", () => {
    function LeavingReplyBox() {
      useEffect(() => () => localStorage.setItem("weft.reply.c1", "typed just now"), []);
      return null;
    }
    const onSend = vi.fn(() => Promise.resolve());
    const view = render(<LeavingReplyBox />);
    view.rerender(<ReviewPanel card={card} items={[]} onSend={onSend} />);
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("typed just now");
  });
});

describe("ReviewPanel dropped files", () => {
  it("takes files dropped on its card, since it stands in for the reply box", () => {
    setup();
    expect(screen.getByRole("textbox", { name: "Message" }).closest("[data-handed-to]")).toHaveAttribute("data-handed-to", "c1");
  });
});

// The feedback you write on a step must never become unreachable: stepping on keeps it, and
// finishing the review sends it.
describe("ReviewPanel unsent feedback", () => {
  it("says how many steps still hold feedback you haven't sent", async () => {
    setup();
    await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "the login is broken");
    await userEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(screen.getByText(/1 step with unsent feedback/)).toBeTruthy();
  });

  it("keeps the feedback you wrote when you step away from a step", async () => {
    setup();
    const box = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(box, "the login is broken");
    await userEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(box).toHaveValue("");
    await userEvent.click(screen.getByRole("button", { name: "Previous step" }));
    expect(box).toHaveValue("the login is broken");
  });

  it("sends the feedback you wrote on a step when you step on", async () => {
    const { onSend } = setup();
    await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "the login is broken");
    await userEvent.click(screen.getByRole("button", { name: "Looks good, next" }));
    expect(onSend).toHaveBeenCalledWith(expect.stringContaining("the login is broken"));
  });

  it("sends the feedback you wrote on the last step when you finish", async () => {
    const { onSend } = setup();
    const box = screen.getByRole("textbox", { name: "Message" });
    await userEvent.click(screen.getByRole("button", { name: "Next step" }));
    await userEvent.type(box, "the logo is wrong");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onSend).toHaveBeenCalledWith(expect.stringContaining("the logo is wrong"));
    expect(onSend).toHaveBeenCalledWith("/weft:done");
  });

  it("sends the feedback of every step that still holds some, in one message", async () => {
    const { onSend } = setup();
    const box = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(box, "the login is broken");
    await userEvent.click(screen.getByRole("button", { name: "Next step" }));
    await userEvent.type(box, "the logo is wrong");
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    const message = onSend.mock.calls.map((call) => call[0]).find((text) => text.includes("the login is broken"));
    expect(message).toContain("the login is broken");
    expect(message).toContain("the logo is wrong");
  });

  it("sends feedback written on an earlier step from a step whose box is empty", async () => {
    const { onSend } = setup();
    await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "the login is broken");
    await userEvent.click(screen.getByRole("button", { name: "Next step" }));
    const send = screen.getByRole("button", { name: "Send feedback" });
    expect(send).toBeEnabled();
    await userEvent.click(send);
    expect(onSend).toHaveBeenCalledWith(expect.stringContaining("step 1 of 2, “First”:\nthe login is broken"));
    expect(screen.queryByText(/unsent feedback/)).toBeNull();
    expect(send).toBeDisabled();
  });

  it("keeps the feedback and says why when sending it fails", async () => {
    const onSend = vi.fn<(text: string) => Promise<void>>(() => Promise.reject(new Error("offline")));
    render(<ReviewPanel card={card} items={[]} onSend={onSend} />);
    await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "the login is broken{Enter}");
    expect(await screen.findByText("offline")).toBeTruthy();
    expect(localStorage.getItem("weft.review.c1.0")).toBe("the login is broken");
    expect(screen.getByRole("button", { name: "Send feedback" })).toBeEnabled();
  });

  it("stays on the step when its feedback fails to go out with the approval", async () => {
    const onSend = vi.fn<(text: string) => Promise<void>>(() => Promise.reject(new Error("offline")));
    render(<ReviewPanel card={card} items={[]} onSend={onSend} />);
    await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "the login is broken");
    await userEvent.click(screen.getByRole("button", { name: "Looks good, next" }));
    expect(await screen.findByText("offline")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /First/ })).toBeTruthy();
  });
});

describe("ReviewPanel held messages and Done", () => {
  const last = async () => userEvent.click(screen.getByRole("button", { name: "Next step" }));

  it("shows the messages held on the card, which the reply box would, and takes one back into the step's box", async () => {
    const held = makeCard({ id: "c1", review, scheduled: [{ id: "m1", text: "also fix the footer", at: 1, afterRestart: true }] });
    render(<ReviewPanel card={held} items={[]} onSend={vi.fn(() => Promise.resolve())} />);
    expect(screen.getByText("also fix the footer")).toBeInTheDocument();
    await userEvent.click(screen.getByText("also fix the footer"));
    expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("also fix the footer");
    expect(unschedule).toHaveBeenCalledWith("c1", "m1");
  });

  it("stops a still-running Codex turn before sending queued review feedback", async () => {
    const text = "Review feedback on step 1";
    const held = makeCard({ id: "c1", backend: "codex", column: "review", review, scheduled: [{ id: "m1", text, at: 1, afterTurn: true }] });
    let stopped!: () => void;
    stop.mockImplementationOnce(() => new Promise<void>((resolve) => { stopped = resolve; }));
    const onSend = vi.fn(() => Promise.resolve());
    render(<ReviewPanel card={held} items={[]} onSend={onSend} />);

    await userEvent.click(screen.getByRole("button", { name: "Send now" }));
    expect(unschedule).toHaveBeenCalledWith("c1", "m1");
    expect(stop).toHaveBeenCalledWith("c1");
    expect(onSend).not.toHaveBeenCalled();
    stopped();
    await waitFor(() => expect(onSend).toHaveBeenCalledExactlyOnceWith(text));
  });

  it("sends Done once while it's on its way", async () => {
    let finish = () => {};
    const onSend = vi.fn<(text: string) => Promise<void>>(() => new Promise((resolve) => (finish = resolve)));
    render(<ReviewPanel card={card} items={[]} onSend={onSend} />);
    await last();
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.getByRole("button", { name: "Done sent" })).toBeDisabled();
    finish();
    expect(await screen.findByRole("button", { name: "Done" })).toBeEnabled();
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("keeps Done off while a /weft:done is held on the card, and says why a failed one didn't go", async () => {
    const held = makeCard({ id: "c1", review, scheduled: [{ id: "d", text: "/weft:done", at: 1, afterRestart: true }] });
    const view = render(<ReviewPanel card={held} items={[]} onSend={vi.fn(() => Promise.resolve())} />);
    await last();
    expect(screen.getByRole("button", { name: "Done sent" })).toBeDisabled();
    view.unmount();
    render(<ReviewPanel card={card} items={[]} onSend={vi.fn(() => Promise.reject(new Error("worker unreachable")))} />);
    await last();
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("worker unreachable")).toBeInTheDocument();
  });
});
