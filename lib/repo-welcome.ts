import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./store";
import { welcomeHtml } from "./repo-welcome-page";

// A repo's own welcome, for a computer that just set it up from a vault another computer sent
// (docs/architecture/teams-vault.md, "Receiving a vault on a computer without the repo"): its docs/welcome page,
// else its README, else its SOUL.md, rendered as a page in the browser pane, with how to install and start it.

// The files a repo greets a newcomer with, best first.
export const WELCOME_FILES = ["docs/welcome.md", "docs/WELCOME.md", "WELCOME.md", "README.md", "readme.md", "Readme.md", "SOUL.md"];

export interface WelcomeSource {
  // Relative to the repo, e.g. README.md.
  file: string;
  markdown: string;
}

// The longest Markdown the page renders: a README the size of a book would stall the pane.
const MAX_MARKDOWN = 200_000;

export function welcomeSource(folder: string): WelcomeSource | null {
  for (const file of WELCOME_FILES) {
    const full = path.join(/*turbopackIgnore: true*/ folder, file);
    try {
      if (!fs.statSync(full).isFile()) continue;
      return { file, markdown: fs.readFileSync(full, "utf8").slice(0, MAX_MARKDOWN) };
    } catch {
      // Not there; the next one.
    }
  }
  return null;
}

// The package manager its lockfile names; npm when none does.
export function packageManager(folder: string): "pnpm" | "yarn" | "bun" | "npm" {
  const has = (f: string) => fs.existsSync(path.join(/*turbopackIgnore: true*/ folder, f));
  if (has("pnpm-lock.yaml")) return "pnpm";
  if (has("yarn.lock")) return "yarn";
  if (has("bun.lockb") || has("bun.lock")) return "bun";
  return "npm";
}

export interface RunCommands {
  install: string | null;
  dev: string | null;
}

// How to install and start it: package.json's dev script (else start), run with its own package manager. Nothing for
// a repo without a package.json; the first card works that out.
export function runCommands(folder: string): RunCommands {
  let pkg: { scripts?: Record<string, string> };
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(/*turbopackIgnore: true*/ folder, "package.json"), "utf8")) as typeof pkg;
  } catch {
    return { install: null, dev: null };
  }
  const pm = packageManager(folder);
  const script = pkg.scripts?.dev ? "dev" : pkg.scripts?.start ? "start" : null;
  return { install: `${pm} install`, dev: script ? `${pm} run ${script}` : null };
}

export interface WelcomeInput {
  folder: string;
  // owner/name.
  repo: string;
  // The computer (or person) that sent the vault, for the page's first line.
  from?: string;
  // Weft wrote .env.local from the vault.
  envWritten?: boolean;
}

export interface Welcome extends RunCommands {
  // file:// URL of the page, for the pane and the first card.
  page: string;
  // Which file it rendered (README.md…), or null when the repo has none.
  source: string | null;
}

// Where it lives: ~/.weft/show/welcome/<owner>-<name>/index.html, so a restart keeps it and the library can star it.
export function welcomeFile(repo: string, dir = path.join(DATA_DIR, "show", "welcome")) {
  const slug = repo.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^[-.]+|-+$/g, "") || "repo";
  return path.join(dir, slug, "index.html");
}

// Writes the page and says where it is and how to run the repo.
export function writeWelcome(input: WelcomeInput, dir?: string): Welcome {
  const source = welcomeSource(input.folder);
  const commands = runCommands(input.folder);
  const file = welcomeFile(input.repo, dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, welcomeHtml({ ...input, ...commands, source }));
  return { page: `file://${file}`, source: source?.file ?? null, ...commands };
}

// The first card's prompt: get the repo running here and show it, not build anything yet.
export function firstCardPrompt({ repo, folder, install, dev, envWritten }: WelcomeInput & RunCommands): string {
  const steps = [
    `This computer just set up ${repo} in ${folder}, from a vault another computer sent it.`,
    install ? `Install its dependencies (${install}).` : "Work out how this project installs its dependencies, from its README, and install them.",
    dev ? `Start its dev server with ${dev} (through Weft's dev server tool) and show it in the browser pane.` : "Find how it runs (README, package.json, Makefile) and start it, then show it in the browser pane.",
    envWritten
      ? "Weft wrote .env.local from the vault. If the app still asks for a key, name it and add it to the vault as a blank."
      : "Its secrets are in the 🔐 vault. If the app needs them in a file, say which and offer to have Weft write .env.local.",
    "Then give me a short tour: what this project is, how it is laid out, and where to start.",
  ];
  return steps.join("\n\n");
}
