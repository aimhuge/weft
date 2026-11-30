import { describe, expect, it, vi } from "vitest";
import { heldUpdateLine, workerNotes } from "./worker-notes";

const client = (data: unknown) => {
  const inFn = vi.fn(() => Promise.resolve({ data }));
  return { client: { from: () => ({ select: () => ({ in: inFn }) }) } as never, inFn };
};

describe("workerNotes", () => {
  it("maps each worker with a note, and reads nothing for no workers", async () => {
    const c = client([{ id: "w1", update_note: "Update to a is waiting for the worker to go idle." }, { id: "w2", update_note: null }]);
    expect(await workerNotes(c.client, ["w1", "w2"])).toEqual(new Map([["w1", "Update to a is waiting for the worker to go idle."]]));
    expect(await workerNotes(c.client, [])).toEqual(new Map());
    expect(c.inFn).toHaveBeenCalledOnce();
  });

  it("leaves the notes off when the read fails", async () => {
    expect(await workerNotes(client(null).client, ["w1"])).toEqual(new Map());
  });
});

describe("heldUpdateLine", () => {
  it("keeps only the held update", () => {
    expect(heldUpdateLine("Update to abc is waiting for a card: “A”, “B.c” and 2 more. Browser runs without sandbox.")).toBe(
      "Update to abc is waiting for a card: “A”, “B.c” and 2 more.",
    );
    const asking = "Update to abc is waiting for a card: “Q” (needs your answer). With no answer it updates anyway in 3 min, and the card asks again after.";
    expect(heldUpdateLine(`${asking} Browser runs without sandbox.`)).toBe(asking);
    expect(heldUpdateLine("Update to abc is waiting for the worker to go idle")).toBe("Update to abc is waiting for the worker to go idle");
  });

  it("is null when nothing is held", () => {
    expect(heldUpdateLine(undefined)).toBeNull();
    expect(heldUpdateLine("Browser runs without sandbox.")).toBeNull();
    expect(heldUpdateLine("Update to abc failed to load.")).toBeNull();
  });
});
