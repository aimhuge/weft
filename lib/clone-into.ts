import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runClone } from "./clone-progress";
import { githubRepoOf } from "./repos";

// Cloning a repo into the folder you picked (lib/repos.ts cloneRepo picks ~/dev/<name> itself), for Set it up on a
// vault another computer sent here (docs/architecture/teams-vault.md, "Receiving a vault on a computer without the
// repo"). Through the GitHub CLI with your own sign-in, as every clone in Weft is (lib/clone-progress.ts).

const FULL_NAME = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

// ~ and ~/x are your home folder; anything else must be absolute.
export function expandHome(folder: string, home = os.homedir()): string {
  const f = folder.trim();
  if (f === "~") return home;
  if (f.startsWith("~/")) return path.join(home, f.slice(2));
  return f;
}

// What went wrong, in words: a private repo you can't reach says so instead of gh's "Could not resolve".
export function cloneErrorText(fullName: string, err: unknown): string {
  const e = (err ?? {}) as { code?: string; message?: string };
  if (e.code === "ENOENT") return "The GitHub CLI isn't installed. brew install gh, then gh auth login.";
  const text = String(e.message ?? err).trim();
  if (/auth login|not logged/i.test(text)) return "The GitHub CLI isn't signed in. Run gh auth login, then try again.";
  if (/could not resolve to a repository|repository not found|not found|403|permission/i.test(text)) {
    return `Your GitHub account can't reach ${fullName}. It's private or it moved: ask its owner to add you on GitHub, then try again.`;
  }
  return `Couldn't clone ${fullName}: ${text.split("\n").slice(-2).join(" ")}`;
}

const isEmptyDir = (dir: string) => fs.readdirSync(/*turbopackIgnore: true*/ dir).length === 0;

// Clones owner/name into `folder` (made if missing) and answers the folder. A folder that's already a clone of the repo
// is used as it is; any other folder with something in it is refused, so nothing of yours is overwritten.
export async function cloneInto(fullName: string, folder: string, clone = runClone): Promise<string> {
  if (!FULL_NAME.test(fullName)) throw new Error("Pick a repo like owner/name.");
  const target = path.resolve(expandHome(folder));
  if (!path.isAbsolute(expandHome(folder))) throw new Error("Pick a full folder path, like ~/dev/name.");
  if (fs.existsSync(/*turbopackIgnore: true*/ target)) {
    if (githubRepoOf(target)?.toLowerCase() === fullName.toLowerCase()) return target;
    if (!fs.statSync(/*turbopackIgnore: true*/ target).isDirectory() || !isEmptyDir(target)) {
      throw new Error(`${folder} already has something in it. Pick an empty or new folder.`);
    }
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  try {
    await clone(fullName, target);
  } catch (err) {
    throw new Error(cloneErrorText(fullName, err));
  }
  return target;
}
