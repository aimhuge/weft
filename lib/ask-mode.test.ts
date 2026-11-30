import { describe, expect, it } from "vitest";
import { ASK_LINE, ASK_TAG, askColumn, askFromBody, buildThreadPatch, isAsk } from "./ask-mode";
import { ENV_TAG, stripEnvBlock } from "./env-block";
import type { Column } from "./types";

describe("isAsk", () => {
  it("is true only for a card flagged ask", () => {
    expect(isAsk({ ask: true })).toBe(true);
    expect(isAsk({})).toBe(false);
    expect(isAsk(undefined)).toBe(false);
  });
});

describe("askFromBody", () => {
  it("flags the card and adds the ask tag to the ones it has, as yours", () => {
    expect(askFromBody({ ask: true }, ["bug"])).toEqual({ ask: true, tags: ["bug", ASK_TAG], tagsBy: "user" });
    expect(askFromBody({ ask: true }, undefined)).toEqual({ ask: true, tags: [ASK_TAG], tagsBy: "user" });
    expect(askFromBody({ ask: true }, [ASK_TAG])).toMatchObject({ tags: [ASK_TAG] });
  });

  it("leaves an ordinary card alone, a truthy non-true value too", () => {
    expect(askFromBody({}, ["bug"])).toEqual({});
    expect(askFromBody({ ask: "yes" }, undefined)).toEqual({});
  });
});

describe("askColumn", () => {
  const ask = { ask: true as const };
  it("files an answered Ask turn in Done, whatever its status line said", () => {
    for (const column of ["review", "done", "backlog"] as Column[]) expect(askColumn(ask, column, false), column).toBe("done");
  });

  it("keeps Needs you (it asked something back), a running card and a failed or stopped turn", () => {
    expect(askColumn(ask, "needs_you", false)).toBe("needs_you");
    expect(askColumn(ask, "running", false)).toBe("running");
    expect(askColumn(ask, "review", true)).toBe("review");
  });

  it("changes nothing for an ordinary card", () => {
    expect(askColumn({}, "review", false)).toBe("review");
    expect(askColumn(undefined, "review", false)).toBe("review");
  });
});

describe("buildThreadPatch", () => {
  it("drops the flag and the ask tag, keeping the other tags", () => {
    expect(buildThreadPatch({ tags: ["bug", ASK_TAG] })).toEqual({ ask: undefined, tags: ["bug"] });
    expect(buildThreadPatch({})).toEqual({ ask: undefined, tags: [] });
  });
});

describe("ASK_LINE", () => {
  it("fits the env block's pattern, so the thread never shows it", () => {
    expect(ASK_LINE).not.toMatch(/[<\n]/);
    const block = `<${ENV_TAG}>\nhost: x\nfrom: y\ntime: z\n${ASK_LINE}\n</${ENV_TAG}>\n\nWhat is a weft?`;
    expect(stripEnvBlock(block)).toBe("What is a weft?");
  });

  it("asks for column=done and no review tour", () => {
    expect(ASK_LINE).toContain("column=done");
    expect(ASK_LINE).toContain("review tour");
  });
});
