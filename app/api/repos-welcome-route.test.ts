import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("@/lib/settings", () => ({
  listProjects: vi.fn(() => [{ path: "/u/dev/g" }]),
  touchProject: vi.fn(),
  defaultBackend: vi.fn(() => "claude"),
}));
vi.mock("@/lib/repo-welcome", () => ({
  writeWelcome: vi.fn(() => ({ page: "file:///w/index.html", source: "README.md", install: "pnpm install", dev: "pnpm run dev" })),
  firstCardPrompt: vi.fn(() => "run it"),
}));
vi.mock("@/lib/clone-into", () => ({ cloneInto: vi.fn(() => Promise.resolve("/u/dev/g")) }));
vi.mock("@/lib/repos", () => ({ cloneRepo: vi.fn(() => Promise.resolve("/u/dev/auto")) }));

const welcome = await import("@/lib/repo-welcome");
const cloneLib = await import("@/lib/clone-into");
const repos = await import("@/lib/repos");
const welcomeRoute = await import("./repos/welcome/route");
const cloneRoute = await import("./repos/clone/route");

const TOKEN = { host: "localhost:3457", "x-weft-token": "1", "content-type": "application/json" };
const post = (url: string, body: unknown, headers: Record<string, string> = TOKEN) => new Request(`http://localhost:3457/api${url}`, { method: "POST", headers, body: JSON.stringify(body) });

beforeEach(() => vi.clearAllMocks());

describe("POST /api/repos/welcome", () => {
  it("writes the page for a board folder and answers the first card's prompt and backend", async () => {
    const res = await welcomeRoute.POST(post("/repos/welcome", { folder: "/u/dev/g", repo: "a/g", from: "m5air", envWritten: true }));
    expect(await res.json()).toEqual({ page: "file:///w/index.html", source: "README.md", install: "pnpm install", dev: "pnpm run dev", prompt: "run it", backend: "claude" });
    expect(welcome.writeWelcome).toHaveBeenCalledWith({ folder: "/u/dev/g", repo: "a/g", from: "m5air", envWritten: true });
  });

  it("refuses a folder not on the board, and a bad repo", async () => {
    expect((await welcomeRoute.POST(post("/repos/welcome", { folder: "/etc", repo: "a/g" }))).status).toBe(400);
    expect((await welcomeRoute.POST(post("/repos/welcome", { folder: "/u/dev/g", repo: "nope" }))).status).toBe(400);
    expect(welcome.writeWelcome).not.toHaveBeenCalled();
  });

  it("leaves out an empty sender, and answers a failure", async () => {
    await welcomeRoute.POST(post("/repos/welcome", { folder: "/u/dev/g", repo: "a/g" }));
    expect(welcome.writeWelcome).toHaveBeenCalledWith({ folder: "/u/dev/g", repo: "a/g", from: undefined, envWritten: false });
    vi.mocked(welcome.writeWelcome).mockImplementationOnce(() => {
      throw new Error("disk full");
    });
    expect((await welcomeRoute.POST(post("/repos/welcome", { folder: "/u/dev/g", repo: "a/g" }))).status).toBeGreaterThanOrEqual(400);
  });

  it("refuses a foreign host", async () => {
    expect((await welcomeRoute.POST(post("/repos/welcome", {}, { host: "evil.com" }))).status).toBe(403);
  });
});

describe("POST /api/repos/clone with a folder", () => {
  it("clones into that folder", async () => {
    const res = await cloneRoute.POST(post("/repos/clone", { fullName: "a/g", folder: "~/dev/g" }));
    expect(((await res.json()) as { path: string }).path).toBe("/u/dev/g");
    expect(cloneLib.cloneInto).toHaveBeenCalledWith("a/g", "~/dev/g");
    expect(repos.cloneRepo).not.toHaveBeenCalled();
  });

  it("picks ~/dev itself without one", async () => {
    await cloneRoute.POST(post("/repos/clone", { fullName: "a/g" }));
    expect(repos.cloneRepo).toHaveBeenCalledWith("a/g");
  });
});
