import { beforeEach, describe, expect, it, vi } from "vitest";

const child = vi.hoisted(() => ({ exec: vi.fn() }));
vi.mock("node:child_process", () => ({
  execFile: Object.assign(child.exec, {
    [Symbol.for("nodejs.util.promisify.custom")]: (bin: string, args: string[], options: unknown) => {
      child.exec(bin, args, options);
      const stdout = args.includes("--absolute-git-dir") ? "C:/project/.git\n.git\n" : args[0] === "rev-parse" ? "abc1234\n" : "0\n";
      return Promise.resolve({ stdout, stderr: "" });
    },
  }),
}));

const { warmHostFacts, resetHostFacts } = await import("./host-facts");
const { createGitWatch } = await import("./slack-git");

beforeEach(() => {
  child.exec.mockClear();
  resetHostFacts();
});

describe("background Git checks", () => {
  it("keeps host startup checks hidden while reading the commit and behind count", async () => {
    await warmHostFacts("C:/project");
    expect(child.exec).toHaveBeenCalledTimes(2);
    for (const [, , options] of child.exec.mock.calls) {
      expect(options).toMatchObject({ windowsHide: true, timeout: 10_000 });
    }
  });

  it("keeps project discovery hidden when the Git watcher starts", async () => {
    const watch = createGitWatch({ onCommits: vi.fn(), onPush: vi.fn() });
    await watch.tick(["C:/project"]);
    expect(child.exec).toHaveBeenCalledWith("git", ["rev-parse", "--absolute-git-dir", "--git-common-dir"],
      expect.objectContaining({ cwd: "C:/project", windowsHide: true }));
  });
});
