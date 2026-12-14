import { describe, expect, it } from "vitest";
import { notesBlocks, spans } from "./release-notes.cjs";

describe("spans", () => {
  it("splits bold and code out of a line", () => {
    expect(spans("a **b** `c` d")).toEqual([{ text: "a " }, { text: "b", bold: true }, { text: " " }, { text: "c", code: true }, { text: " d" }]);
  });

  it("keeps a plain line whole", () => {
    expect(spans("plain")).toEqual([{ text: "plain" }]);
  });
});

describe("notesBlocks", () => {
  it("turns a CHANGELOG section into headings, items and paragraphs", () => {
    const md = "0.9.10 includes 0.9.9.\n\n### Added\n\n- **See who has your secrets.** Every vault lists them.\n- Two\n\n### Fixed\n\n- Three";
    expect(notesBlocks(md)).toEqual([
      { kind: "para", spans: [{ text: "0.9.10 includes 0.9.9." }] },
      { kind: "heading", text: "Added" },
      { kind: "item", spans: [{ text: "See who has your secrets.", bold: true }, { text: " Every vault lists them." }] },
      { kind: "item", spans: [{ text: "Two" }] },
      { kind: "heading", text: "Fixed" },
      { kind: "item", spans: [{ text: "Three" }] },
    ]);
  });

  it("drops the developer file list after an entry", () => {
    const [item] = notesBlocks("- Vaults list holders. (`components/VaultHolders.tsx`, `lib/settings-search-vaults.ts`)");
    expect(item).toEqual({ kind: "item", spans: [{ text: "Vaults list holders." }] });
  });

  it("keeps a parenthetical that isn't only code", () => {
    const [item] = notesBlocks("- Faster (about `2x`) on a long day");
    expect(item).toMatchObject({ kind: "item", spans: [{ text: "Faster (about " }, { text: "2x", code: true }, { text: ") on a long day" }] });
  });

  it("carries an indented line on into its item, and joins a wrapped paragraph", () => {
    expect(notesBlocks("- one\n  two\nthree\nfour")).toEqual([
      { kind: "item", spans: [{ text: "one two" }] },
      { kind: "para", spans: [{ text: "three four" }] },
    ]);
  });

  it("is empty for no notes", () => {
    expect(notesBlocks("")).toEqual([]);
    expect(notesBlocks(undefined as unknown as string)).toEqual([]);
  });
});
