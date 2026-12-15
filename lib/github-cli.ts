import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { credentialVerdict } from "./secret-guard-credentials";

// The GitHub CLI, run by Weft's own server process and lent to threads as a tool (lib/github-tools.ts).
//
// Why Weft runs it and not the thread: `gh` keeps its token in the macOS keychain, and a thread's sandbox
// can't read the keychain or reach the network (docs/architecture/threads-and-sessions.md). Weft's process can
// do both, so the thread asks for a pull request and Weft runs `gh` itself. The token never enters the
// thread's context, and the thread needs neither `gh` nor a network.
//
// What stays refused: the subcommands that print a sign-in token. They are refused here with the same words
// the Bash guard uses (lib/secret-guard-credentials.ts), so a thread gets one answer whichever way it asks.

const run = promisify(execFile);

// gh's own calls are slow on a cold token and on a big API answer; long enough to be useful, short enough
// that a stuck call doesn't hold a thread's turn open.
export const GH_TIMEOUT_MS = 60_000;
export const GH_MAX_BUFFER = 32 * 1024 * 1024;

/** The gh subcommands that print the user's token, refused with the guard's own wording. */
export function ghCredentialRefusal(args: string[]): string | null {
  return credentialVerdict(["gh", ...args]);
}

export interface GhResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/**
 * Runs gh with the given arguments and returns what it said.
 *
 * It throws when gh fails, with the error in words the user can act on (ghError in lib/github-issues.ts).
 */
export async function runGh(args: string[], cwd: string): Promise<string> {
  const refusal = ghCredentialRefusal(args);
  if (refusal) throw new Error(refusal);
  try {
    const { stdout } = await run("gh", args, { windowsHide: true, cwd, timeout: GH_TIMEOUT_MS, maxBuffer: GH_MAX_BUFFER });
    return stdout.trim();
  } catch (err) {
    throw new Error(ghFailure(err, cwd));
  }
}

/**
 * Runs gh and hands it a body on stdin (`gh api --input -`).
 *
 * The body never appears in the process list, so it can't be read off the command line — and it's the only
 * way gh takes a JSON request body without writing a file.
 */
export async function runGhWithInput(args: string[], cwd: string, input: string): Promise<string> {
  const refusal = ghCredentialRefusal(args);
  if (refusal) throw new Error(refusal);
  return new Promise<string>((resolve, reject) => {
    const child = spawn("gh", args, { windowsHide: true, cwd, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), GH_TIMEOUT_MS);
    child.stdout.on("data", (chunk) => (stdout += String(chunk)));
    child.stderr.on("data", (chunk) => (stderr += String(chunk)));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new Error(ghFailure(err, cwd)));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(ghFailure(Object.assign(new Error(stderr || `gh exited with ${code}`), { stderr, code }), cwd)));
    });
    child.stdin.end(input);
  });
}

/** What went wrong with gh, in words the user can act on. */
export function ghFailure(err: unknown, cwd: string): string {
  const e = err as { stderr?: string; message?: string; code?: string };
  if (e.code === "ENOENT") return "The GitHub CLI isn't installed. brew install gh, then gh auth login.";
  const said = (e.stderr || e.message || String(err)).trim();
  if (/auth login|not logged|authentication/i.test(said)) return "The GitHub CLI isn't logged in. Run gh auth login.";
  if (/no git remote|none of the git remotes|not a git repository|could not determine/i.test(said)) {
    return `${cwd.split("/").filter(Boolean).pop() ?? cwd} has no GitHub remote, so gh can't find the repo. Pass --repo owner/name.`;
  }
  return said.split("\n").filter(Boolean).slice(-3).join(" ");
}

/**
 * The repo a call is about: the one given, or the folder's own remote.
 *
 * gh would work this out itself from the folder, but only when the folder is a checkout with a GitHub
 * remote. A thread's cwd can be a worktree or a plain folder, and a card can be about a repo that isn't
 * the one it sits in, so the tool takes --repo when the thread knows it.
 */
export function repoArgs(repo: string | undefined): string[] {
  return repo ? ["--repo", repo] : [];
}

/** Reads a repo's issues, pull requests or releases as JSON, with the fields a thread asks for. */
export async function ghJson<T>(args: string[], cwd: string, fields = "number,title,url,state,author,createdAt,updatedAt,labels"): Promise<T> {
  const out = await runGh([...args, "--json", fields], cwd);
  try {
    return JSON.parse(out) as T;
  } catch {
    throw new Error(`gh returned something that isn't JSON: ${out.slice(0, 200)}`);
  }
}
