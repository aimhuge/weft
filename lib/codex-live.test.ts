import { afterEach, describe, expect, it } from "vitest";
import { adoptCodexModels, codexLabel, isCodexList, parseCodexModels } from "./codex-live";
import { ALL_MODEL_IDS, CODEX_DEFAULT_MODEL, MODELS, backendFor, isModelValue, modelLabel, modelOn } from "./new-thread";

// Codex's own model/list answer, folded into the fixed list so a model newer than the build shows in the menus.

const SHIPPED = MODELS.codex.slice();
afterEach(() => adoptCodexModels([]));

const answer = (...data: unknown[]) => ({ data, nextCursor: null });

describe("codexLabel", () => {
  it("reads Codex's dashed names like the shipped labels", () => {
    expect(codexLabel("GPT-6.2-Sol")).toBe("GPT-6.2 Sol");
    expect(codexLabel("GPT-7-Nova")).toBe("GPT-7 Nova");
    expect(codexLabel("GPT-6.1 Terra")).toBe("GPT-6.1 Terra");
    expect(codexLabel("o5-mini")).toBe("o5-mini");
  });
});

describe("parseCodexModels", () => {
  it("keeps each visible model once, by id, with its display name", () => {
    expect(parseCodexModels(answer(
      { id: "gpt-7-nova", model: "gpt-7-nova", displayName: "GPT-7-Nova", hidden: false },
      { id: "gpt-7-nova", displayName: "again" },
      { id: "gpt-secret", displayName: "Hidden", hidden: true },
      { model: "gpt-6.2-sol" },
      { id: CODEX_DEFAULT_MODEL },
      { id: " " },
      null,
    ))).toEqual([
      { id: "gpt-7-nova", label: "GPT-7 Nova" },
      { id: "gpt-6.2-sol", label: "gpt-6.2-sol" },
    ]);
  });

  it("is null for anything that isn't an answer with models", () => {
    expect(parseCodexModels(null)).toBeNull();
    expect(parseCodexModels({ data: "no" })).toBeNull();
    expect(parseCodexModels(answer({ hidden: true, id: "x" }))).toBeNull();
  });
});

describe("isCodexList", () => {
  it("accepts { id, label } rows only", () => {
    expect(isCodexList([{ id: "a", label: "A" }])).toBe(true);
    expect(isCodexList([{ id: "a" }])).toBe(false);
    expect(isCodexList([null])).toBe(false);
    expect(isCodexList({})).toBe(false);
  });
});

describe("adoptCodexModels", () => {
  it("puts a model only Codex names after Codex's own row, and every check knows it", () => {
    expect(adoptCodexModels([{ id: "gpt-7-nova", label: "GPT-7 Nova" }, { id: "gpt-6.2-sol", label: "GPT-6.2-Sol" }])).toBe(true);
    expect(MODELS.codex.map((m) => m.id)).toEqual([CODEX_DEFAULT_MODEL, "gpt-7-nova", ...SHIPPED.slice(1).map((m) => m.id)]);
    expect(MODELS.codex.find((m) => m.id === "gpt-6.2-sol")?.label).toBe("GPT-6.2 Sol");
    expect(ALL_MODEL_IDS.has("gpt-7-nova")).toBe(true);
    expect(backendFor("gpt-7-nova")).toBe("codex");
    expect(isModelValue("gpt-7-nova")).toBe(true);
    expect(modelOn("codex", "gpt-7-nova")).toBe("gpt-7-nova");
    expect(modelLabel("gpt-7-nova")).toBe("GPT-7 Nova");
  });

  it("is a no-op when nothing changed, and a newer answer replaces the last one's models", () => {
    adoptCodexModels([{ id: "gpt-7-nova", label: "GPT-7 Nova" }]);
    expect(adoptCodexModels([{ id: "gpt-7-nova", label: "GPT-7 Nova" }])).toBe(false);
    expect(adoptCodexModels([{ id: "gpt-7.1-nova", label: "GPT-7.1 Nova" }])).toBe(true);
    expect(ALL_MODEL_IDS.has("gpt-7-nova")).toBe(false);
    expect(ALL_MODEL_IDS.has("gpt-7.1-nova")).toBe(true);
    expect(adoptCodexModels([])).toBe(true);
    expect(MODELS.codex).toEqual(SHIPPED);
  });

  it("keeps an id another CLI also lists when the Codex model goes away", () => {
    const other = MODELS.puku[0]!.id;
    adoptCodexModels([{ id: other, label: "Same id" }]);
    adoptCodexModels([]);
    expect(ALL_MODEL_IDS.has(other)).toBe(true);
  });
});
