// Release notes as blocks the Software Update window draws with textContent: the feed's notes are the CHANGELOG
// section in markdown, and the window must never put them in as HTML. Headings, bullets and paragraphs, with
// **bold** and `code` spans; the file lists after an entry ("(`lib/x.ts`, `components/Y.tsx`)") are for
// developers, so they're dropped here (the release page on GitHub keeps them).

// A parenthetical made only of `code` spans, like "(`lib/a.ts`, `lib/b.ts`)".
const FILE_LIST = /\s*\((?:\s*`[^`]+`\s*,?)+\)/g;

/** @typedef {{ text: string, bold?: boolean, code?: boolean }} Span */
/** @typedef {{ kind: "heading", text: string } | { kind: "item" | "para", spans: Span[] }} Block */

// "a **b** `c`" → [{ text: "a " }, { text: "b", bold: true }, { text: " " }, { text: "c", code: true }].
/** @param {string} line @returns {Span[]} */
function spans(line) {
  const out = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let at = 0;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    if (m.index > at) out.push({ text: line.slice(at, m.index) });
    out.push(m[1] !== undefined ? { text: m[1], bold: true } : { text: m[2], code: true });
    at = m.index + m[0].length;
  }
  if (at < line.length) out.push({ text: line.slice(at) });
  return out;
}

// Lines into blocks: "#" lines are headings, "- " or "* " lines start an item, an indented line carries the item on,
// and other lines join into a paragraph until a blank line.
/** @param {string} markdown @returns {Block[]} */
function notesBlocks(markdown) {
  /** @type {{ kind: string, text: string }[]} */
  const raw = [];
  for (const line of String(markdown || "").replace(FILE_LIST, "").split("\n")) {
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const item = /^[-*]\s+(.*)$/.exec(line);
    const last = raw[raw.length - 1];
    if (!line.trim()) raw.push({ kind: "gap", text: "" });
    else if (heading) raw.push({ kind: "heading", text: heading[1].trim() });
    else if (item) raw.push({ kind: "item", text: item[1].trim() });
    else if (last && (last.kind === "para" || (last.kind === "item" && /^\s/.test(line)))) last.text += ` ${line.trim()}`;
    else raw.push({ kind: "para", text: line.trim() });
  }
  return raw
    .filter((b) => b.kind !== "gap")
    .map((b) => (b.kind === "heading" ? { kind: "heading", text: b.text } : { kind: b.kind, spans: spans(b.text) }));
}

module.exports = { notesBlocks, spans };
