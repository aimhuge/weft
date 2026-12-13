import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { firstCardPrompt, packageManager, runCommands, welcomeFile, welcomeSource, writeWelcome } from "./repo-welcome";
import { renderMarkdown, welcomeHtml } from "./repo-welcome-page";

const repo = (files: Record<string, string>) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "welcome-"));
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  return dir;
};

describe("welcomeSource", () => {
  it("prefers docs/welcome.md, then the README, then SOUL.md", () => {
    expect(welcomeSource(repo({ "README.md": "r", "docs/welcome.md": "w", "SOUL.md": "s" }))).toEqual({ file: "docs/welcome.md", markdown: "w" });
    expect(welcomeSource(repo({ "README.md": "r", "SOUL.md": "s" }))?.file).toBe("README.md");
    expect(welcomeSource(repo({ "SOUL.md": "s" }))?.file).toBe("SOUL.md");
    expect(welcomeSource(repo({ "README.md/x": "a folder named README.md" }))).toBeNull();
    expect(welcomeSource(repo({}))).toBeNull();
  });
});

describe("runCommands", () => {
  it("reads the dev script with the lockfile's package manager", () => {
    expect(runCommands(repo({ "package.json": '{"scripts":{"dev":"next dev"}}', "pnpm-lock.yaml": "" }))).toEqual({ install: "pnpm install", dev: "pnpm run dev" });
    expect(runCommands(repo({ "package.json": '{"scripts":{"start":"node ."}}', "yarn.lock": "" }))).toEqual({ install: "yarn install", dev: "yarn run start" });
    expect(runCommands(repo({ "package.json": "{}" }))).toEqual({ install: "npm install", dev: null });
    expect(runCommands(repo({}))).toEqual({ install: null, dev: null });
  });

  it("knows bun's two lockfiles", () => {
    expect(packageManager(repo({ "bun.lockb": "" }))).toBe("bun");
    expect(packageManager(repo({ "bun.lock": "" }))).toBe("bun");
  });
});

describe("the page", () => {
  it("renders GFM and escapes raw HTML", () => {
    expect(renderMarkdown("| a |\n|---|\n| b |")).toContain("<table>");
    expect(renderMarkdown("<script>alert(1)</script>")).not.toContain("<script>");
  });

  it("says who sent it, what's done and how to start it", () => {
    const html = welcomeHtml({ folder: "/u/dev/g", repo: "fotoflo/groovenfill", from: "MacBook-Air-3", envWritten: true, install: "pnpm install", dev: "pnpm run dev", source: { file: "README.md", markdown: "# Hi" } });
    expect(html).toContain("Welcome to groovenfill");
    expect(html).toContain("MacBook-Air-3 sent you fotoflo/groovenfill.");
    expect(html).toContain("<code>.env.local</code> written");
    expect(html).toContain("<code>pnpm run dev</code>");
    expect(html).toContain('<base href="file:///u/dev/g/">');
    expect(html).toContain("<h1>Hi</h1>");
  });

  it("covers no sender, no .env.local, no commands and no README", () => {
    const html = welcomeHtml({ folder: "/u/g/", repo: "solo", envWritten: false, install: null, dev: null, source: null });
    expect(html).toContain("solo is set up on this computer.");
    expect(html).toContain("Weft can write");
    expect(html).toContain("works out how to run it");
    expect(html).toContain("No README yet");
    expect(html).toContain('<base href="file:///u/g/">');
    expect(welcomeHtml({ folder: "/f", repo: "<b>/x", source: null, install: null, dev: null })).toContain("&lt;b&gt;");
  });
});

describe("writeWelcome", () => {
  it("writes the page under show/welcome and answers its URL", () => {
    const folder = repo({ "README.md": "# G", "package.json": '{"scripts":{"dev":"vite"}}' });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "show-"));
    const w = writeWelcome({ folder, repo: "Fotoflo/Groovenfill", from: "m" }, dir);
    expect(w).toEqual({ page: `file://${path.join(dir, "fotoflo-groovenfill", "index.html")}`, source: "README.md", install: "npm install", dev: "npm run dev" });
    expect(fs.readFileSync(path.join(dir, "fotoflo-groovenfill", "index.html"), "utf8")).toContain("Welcome to Groovenfill");
    expect(writeWelcome({ folder: repo({}), repo: "a/b" }, dir).source).toBeNull();
  });

  it("names the file safely, and defaults under ~/.weft/show", () => {
    // Never a ".." folder, so the page stays under show/welcome.
    expect(welcomeFile("../..", "/s")).toBe("/s/repo/index.html");
    expect(welcomeFile("..", "/s")).toBe("/s/repo/index.html");
    expect(welcomeFile("///", "/s")).toBe("/s/repo/index.html");
    expect(welcomeFile("a/b")).toMatch(/show\/welcome\/a-b\/index\.html$/);
  });
});

describe("firstCardPrompt", () => {
  it("runs what it knows, and works out what it doesn't", () => {
    const known = firstCardPrompt({ folder: "/f", repo: "a/b", install: "pnpm install", dev: "pnpm run dev", envWritten: true });
    expect(known).toContain("(pnpm install)");
    expect(known).toContain("pnpm run dev");
    expect(known).toContain("Weft wrote .env.local");
    const unknown = firstCardPrompt({ folder: "/f", repo: "a/b", install: null, dev: null });
    expect(unknown).toContain("Work out how this project installs");
    expect(unknown).toContain("Find how it runs");
    expect(unknown).toContain("offer to have Weft write .env.local");
  });
});
