import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

// execFile's promisified form calls back with (err, stdout, stderr).
type Callback = (e: Error | null, out?: string, err?: string) => void;

// node's own execFile carries a promisify.custom that resolves { stdout, stderr }; the mock needs one too.
// A custom promisify function returns the promise itself, so the mock's own callback form is kept for the
// error case. The symbol is the well-known one, so the mock factory doesn't need node:util at hoist time.
const CUSTOM = Symbol.for("nodejs.util.promisify.custom");

const execFile = vi.fn<(cmd: string, args: string[], opts: unknown, cb: Callback) => void>();
// A fake child for the stdin path: it takes what was written, and says what it was told to say.
const spawn = vi.fn<(cmd: string, args: string[], opts: unknown) => unknown>();
vi.mock("node:child_process", () => ({
  execFile: Object.assign((cmd: string, args: string[], opts: unknown, cb: Callback) => execFile(cmd, args, opts, cb), {
    [CUSTOM]: (cmd: string, args: string[], opts: unknown) =>
      new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
        execFile(cmd, args, opts, (e: Error | null, out?: string, err?: string) => {
          if (e) reject(e);
          else resolve({ stdout: out ?? "", stderr: err ?? "" });
        });
      }),
  }),
  spawn: (cmd: string, args: string[], opts: unknown) => spawn(cmd, args, opts),
}));

const tools = await import("./github-cli");

beforeEach(() => {
  execFile.mockReset();
  spawn.mockReset();
});

function ghSays(stdout: string, stderr = "") {
  execFile.mockImplementation((_cmd, _args, _opts, cb) => {
    cb(null, stdout, stderr);
  });
}

function ghFails(message: string, code?: string) {
  execFile.mockImplementation((_cmd, _args, _opts, cb) => {
    const err = Object.assign(new Error(message), { stderr: message, code });
    cb(err);
  });
}

describe("runGh", () => {
  it("runs gh with the arguments it was given, in the folder it was given", async () => {
    ghSays("hello\n");
    const out = await tools.runGh(["pr", "list"], "/proj");
    expect(out).toBe("hello");
    expect(execFile).toHaveBeenCalledWith("gh", ["pr", "list"], expect.objectContaining({ cwd: "/proj" }), expect.any(Function));
  });

  it("says when the GitHub CLI isn't installed", async () => {
    ghFails("spawn gh ENOENT", "ENOENT");
    await expect(tools.runGh(["pr", "list"], "/proj")).rejects.toThrow(/isn't installed/);
  });

  it("says when the GitHub CLI isn't logged in", async () => {
    ghFails("gh: To get started with GitHub CLI, please run: gh auth login");
    await expect(tools.runGh(["pr", "list"], "/proj")).rejects.toThrow(/isn't logged in/);
  });

  it("says when the folder has no GitHub remote", async () => {
    ghFails("none of the git remotes configured for this repository match a known GitHub host");
    await expect(tools.runGh(["pr", "list"], "/proj")).rejects.toThrow(/no GitHub remote/);
  });
});

describe("runGhWithInput", () => {
  // A child that takes what was written to it and says what it was told to say.
  function childSays(stdout: string, stderr = "", code = 0) {
    spawn.mockImplementation(() => {
      const stdin = { end: vi.fn() };
      const out = new EventEmitter();
      const err = new EventEmitter();
      const child = Object.assign(new EventEmitter(), { stdout: out, stderr: err, stdin, kill: vi.fn() });
      queueMicrotask(() => {
        out.emit("data", stdout);
        if (stderr) err.emit("data", stderr);
        child.emit("close", code);
      });
      return child;
    });
  }

  it("hands gh the body on stdin and returns what it said", async () => {
    childSays('{"id":1}');
    const out = await tools.runGhWithInput(["api", "--input", "-"], "/proj", '{"name":"x"}');
    expect(out).toBe('{"id":1}');
    const child = spawn.mock.results[0]!.value as { stdin: { end: ReturnType<typeof vi.fn> } };
    expect(child.stdin.end).toHaveBeenCalledWith('{"name":"x"}');
  });

  it("says what went wrong when gh fails", async () => {
    childSays("", "gh: To get started with GitHub CLI, please run: gh auth login", 1);
    await expect(tools.runGhWithInput(["api"], "/proj", "{}")).rejects.toThrow(/isn't logged in/);
  });

  it("refuses a credential command before gh starts", async () => {
    childSays("token");
    await expect(tools.runGhWithInput(["auth", "token"], "/proj", "")).rejects.toThrow(/refused/);
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe("ghCredentialRefusal", () => {  it("refuses the subcommands that print a sign-in token, with the guard's own wording", () => {
    expect(tools.ghCredentialRefusal(["auth", "token"])).toMatch(/refused/);
    expect(tools.ghCredentialRefusal(["auth", "status", "--show-token"])).toMatch(/refused/);
    expect(tools.ghCredentialRefusal(["auth", "git-credential"])).toMatch(/refused/);
    expect(tools.ghCredentialRefusal(["config", "get", "oauth_token"])).toMatch(/refused/);
  });

  it("lets the ordinary calls through", () => {
    expect(tools.ghCredentialRefusal(["pr", "list"])).toBeNull();
    expect(tools.ghCredentialRefusal(["api", "user"])).toBeNull();
    expect(tools.ghCredentialRefusal(["auth", "status"])).toBeNull();
  });

  it("never runs the refusing call", async () => {
    ghSays("s3cret-token");
    await expect(tools.runGh(["auth", "token"], "/proj")).rejects.toThrow(/refused/);
    expect(execFile).not.toHaveBeenCalled();
  });
});

describe("repoArgs", () => {
  it("names the repo when one was given, and stays out of the way when not", () => {
    expect(tools.repoArgs("aimhuge/weft")).toEqual(["--repo", "aimhuge/weft"]);
    expect(tools.repoArgs(undefined)).toEqual([]);
  });
});

describe("ghJson", () => {
  it("asks for the fields it was given and reads the answer", async () => {
    ghSays('[{"number":1,"title":"Fix it"}]');
    const items = await tools.ghJson<{ number: number }>(["pr", "list"], "/proj", "number,title");
    expect(items).toEqual([{ number: 1, title: "Fix it" }]);
    expect(execFile).toHaveBeenCalledWith("gh", ["pr", "list", "--json", "number,title"], expect.anything(), expect.any(Function));
  });

  it("says so when gh answers with something that isn't JSON", async () => {
    ghSays("not json");
    await expect(tools.ghJson(["pr", "list"], "/proj")).rejects.toThrow(/isn't JSON/);
  });
});
