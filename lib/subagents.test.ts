import { describe, expect, it } from "vitest";
import { isSubagentModel, pukuSubagentModel, subagentBackend, subagentEnv, subagentLabel, subagentPrompt } from "./subagents";

describe("subagents", () => {
  it("knows every model either CLI serves, plus choose and inherit", () => {
    for (const m of ["choose", "inherit", "claude-fable-5-1", "claude-haiku-5-5", "opus-4.8", "puku-ai-2.7"]) expect(isSubagentModel(m), m).toBe(true);
    for (const m of ["haiku", "gpt-5", "", undefined, 3]) expect(isSubagentModel(m), String(m)).toBe(false);
    expect(subagentBackend("opus-4.8")).toBe("puku");
    expect(subagentBackend("claude-opus-5-5")).toBe("claude");
    expect(subagentBackend("inherit")).toBeUndefined();
  });

  it("labels a model with its CLI", () => {
    expect(subagentLabel("claude-fable-5-1")).toBe("Fable 5.1 (Claude)");
    expect(subagentLabel("opus-4.8")).toBe("Opus 4.8 (Puku)");
    expect(subagentLabel("choose")).toBe("Let the model choose");
    expect(subagentLabel("inherit")).toBe("Same model as the thread");
    expect(subagentLabel("mystery")).toBe("mystery");
  });

  it("asks a Claude thread to delegate and, when it chooses, how to pick the model", () => {
    const choose = subagentPrompt("choose", "claude");
    expect(choose).toMatch(/^Use subagents/);
    expect(choose).toMatch(/haiku:[\s\S]*sonnet:[\s\S]*opus:/);
    expect(subagentPrompt("choose", "puku")).not.toContain("haiku:");
    expect(subagentPrompt("inherit", "puku")).toContain("same model as this thread");
  });

  it("forces a model the thread's own CLI serves through that CLI's env", () => {
    expect(subagentPrompt("claude-sonnet-5-5", "claude")).toContain("Subagents run on Sonnet 5.5 (Claude) (the user's Weft setting), so leave");
    expect(subagentEnv("claude-sonnet-5-5", "claude")).toEqual({ CLAUDE_CODE_SUBAGENT_MODEL: "claude-sonnet-5-5", CLAUDE_CODE_SUBAGENT_MODEL_FORCE: "1" });
    expect(subagentEnv("puku-ai-2.8", "puku")).toEqual({ PUKU_CLI_SUBAGENT_MODEL: "puku-ai-2.8" });
    expect(subagentEnv("puku-ai-2.7", "puku")).toEqual({ PUKU_CLI_SUBAGENT_MODEL: "puku-ai-2.7" });
    // puku-cli's pinned list calls it "opus"; "opus-4.8" makes it refuse every subagent.
    expect(subagentEnv("opus-4.8", "puku")).toEqual({ PUKU_CLI_SUBAGENT_MODEL: "opus" });
    expect(pukuSubagentModel("haiku")).toBe("opus");
    expect(subagentEnv("inherit", "claude")).toEqual({ CLAUDE_CODE_SUBAGENT_MODEL: "inherit", CLAUDE_CODE_SUBAGENT_MODEL_FORCE: "1" });
    expect(subagentEnv("inherit", "puku")).toEqual({});
    expect(subagentEnv("choose", "claude")).toEqual({});
  });

  it("runs the other CLI's model headless with Bash, and sets no env for it", () => {
    const onClaude = subagentPrompt("opus-4.8", "claude");
    expect(onClaude).toContain('puku-cli -p "<self-contained task>" --model opus-4.8 --allowedTools "Read Grep Glob" --permission-mode dontAsk');
    expect(onClaude).toContain("Opus 4.8 (Puku)");
    expect(subagentPrompt("claude-haiku-5-5", "puku")).toContain("claude -p \"<self-contained task>\" --model claude-haiku-5-5");
    expect(subagentEnv("opus-4.8", "claude")).toEqual({});
    expect(subagentEnv("claude-haiku-5-5", "puku")).toEqual({});
  });

  it.each(["claude", "codex", "goose"] as const)("pins a Codex subagent's model from a %s thread", (backend) => {
    const text = subagentPrompt("gpt-6.2-sol", backend);
    expect(text).toContain(`codex exec --sandbox read-only -c 'approval_policy="never"' --model gpt-6.2-sol "<self-contained task>"`);
  });

  // Goose is the fourth CLI, and it takes none of Claude Code's and puku-cli's shapes: no
  // Agent tool, so no subagent-model env var, and its own `run --text` command line.
  it("labels a Goose model with Goose, not Codex", () => {
    // Each provider serves its own ids, so there is no fixed list to name a Goose model from:
    // the row shows the id unless the user gave it a name.
    expect(subagentLabel("anthropic/claude-sonnet-4.5")).toBe("anthropic/claude-sonnet-4.5 (Goose)");
    // The picker's "goose:" prefix is the picker's business: a label reads the bare id.
    expect(subagentLabel("goose:anthropic/claude-sonnet-4.5")).toBe("anthropic/claude-sonnet-4.5 (Goose)");
  });

  it("sets no subagent env for Goose", () => {
    expect(subagentEnv("anthropic/claude-sonnet-4.5", "goose")).toEqual({});
    expect(subagentEnv("inherit", "goose")).toEqual({});
    expect(subagentEnv("choose", "goose")).toEqual({});
  });

  it("runs a Goose model headless with Goose's own command line", () => {
    const onClaude = subagentPrompt("anthropic/claude-sonnet-4.5", "claude");
    expect(onClaude).toContain('goose run --text "<self-contained task>" --model anthropic/claude-sonnet-4.5');
    // Not Claude Code's flags: Goose takes none of them.
    expect(onClaude).not.toContain("--allowedTools");
    expect(onClaude).not.toContain("--permission-mode");
  });
});

// A Goose thread has no Agent tool, so its prompt must never send it there: every subagent is a Bash run,
// a bare `goose run` for "choose" and "inherit" (it inherits GOOSE_PROVIDER and GOOSE_MODEL), `--model` for
// a picked Goose model, and the other CLI's own line for another CLI's model.
describe("subagentPrompt for a Goose thread", () => {
  it("runs choose and inherit as a bare goose run on the thread's own provider and model", () => {
    for (const model of ["choose", "inherit"]) {
      const text = subagentPrompt(model, "goose");
      expect(text).toContain("You have no Agent tool");
      expect(text).toContain('goose run --text "<self-contained task>"\n');
      expect(text).toContain("same provider and model as this thread");
      expect(text).not.toContain("Agent tool's model input");
      expect(text).not.toContain("Explore agent");
    }
  });

  it("pins a picked Goose model with --model", () => {
    const text = subagentPrompt("openai/gpt-4.1", "goose");
    expect(text).toContain('goose run --text "<self-contained task>" --model openai/gpt-4.1');
    expect(text).not.toContain("which the Agent tool can't reach");
  });

  it("takes the picker's 'goose:' prefix off the id it runs", () => {
    // A Goose row's value carries a "goose:" prefix so it can't be mistaken for another CLI's same
    // id; the command line takes the bare id, because that is the id Goose serves.
    const text = subagentPrompt("goose:openai/gpt-4.1", "goose");
    expect(text).toContain('goose run --text "<self-contained task>" --model openai/gpt-4.1');
    expect(text).not.toContain("--model goose:");
  });

  it("runs another CLI's model with that CLI's line, falling back to doing the work itself", () => {
    const text = subagentPrompt("claude-opus-5-5", "goose");
    expect(text).toContain('claude -p "<self-contained task>" --model claude-opus-5-5');
    expect(text).toContain("say so and do the work yourself");
    expect(text).not.toContain("use the Agent tool");
  });

  it("leaves the other CLIs' prompts on the Agent tool", () => {
    expect(subagentPrompt("anthropic/claude-sonnet-4.5", "claude")).toContain("say so and use the Agent tool");
    expect(subagentPrompt("choose", "claude")).not.toContain("You have no Agent tool");
  });

  it("runs an Antigravity model headless with agy's print mode, read-only in plan mode", () => {
    const text = subagentPrompt("gemini-3.1-pro-high", "claude");
    expect(text).toContain('agy -p "<self-contained task>" --model gemini-3.1-pro-high --mode plan');
    expect(text).toContain("Gemini 3.1 Pro (High) (Antigravity)");
    expect(text).toContain("If it fails because agy isn't installed");
  });

  it("leaves an Antigravity thread without a subagent guide, and runs agy's own default with no --model", () => {
    expect(subagentPrompt("choose", "antigravity")).toBe("");
    expect(subagentPrompt("antigravity-default", "claude")).toContain('agy -p "<self-contained task>" --mode plan');
  });
});
