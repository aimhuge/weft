import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { content: Array<{ type: string; text?: string }>; isError?: boolean };
type Handler = (args: Record<string, unknown>) => Promise<Result>;

vi.mock("@anthropic-ai/claude-agent-sdk", () => ({
  createSdkMcpServer: (options: { name: string; alwaysLoad?: boolean; tools: Array<{ name: string; handler: Handler }> }) => options,
  tool: (name: string, _description: string, _schema: unknown, handler: Handler) => ({ name, handler }),
}));

const runGh = vi.fn();
const runGhWithInput = vi.fn();
const ghJson = vi.fn();
vi.mock("./github-cli", () => ({ runGh, runGhWithInput, ghJson, repoArgs: (repo?: string) => (repo ? ["--repo", repo] : []) }));

vi.mock("./worker-pane", () => ({ onWorker: () => false }));

const tools = await import("./github-tools");
const server = tools.githubMcpServer(() => "/proj") as unknown as { name: string; alwaysLoad: boolean; tools: Array<{ name: string; handler: Handler }> };
const run = (name: string, args: Record<string, unknown> = {}) => server.tools.find((t) => t.name === name)!.handler(args);
const said = (r: Result) => r.content[0]?.text;

beforeEach(() => {
  runGh.mockReset();
  runGhWithInput.mockReset();
  ghJson.mockReset();
  runGh.mockResolvedValue("done");
  runGhWithInput.mockResolvedValue("done");
  ghJson.mockResolvedValue([]);
});

describe("githubMcpServer", () => {
  it("is the github server, loaded up front", () => {
    expect(server.name).toBe("github");
    expect(server.alwaysLoad).toBe(true);
  });

  it("has a tool for each kind of GitHub work", () => {
    expect(server.tools.map((t) => t.name).sort()).toEqual(["api", "issue", "pr", "release", "repo"]);
  });

  it("names every tool in its prompt, and tells the thread not to use gh in Bash", () => {
    for (const name of server.tools.map((t) => t.name)) expect(tools.GITHUB_PROMPT).toContain(`mcp__github__${name}`);
    expect(tools.GITHUB_PROMPT).toMatch(/not with `gh` in Bash/);
  });
});

describe("the pr tool", () => {
  it("lists a repo's pull requests", async () => {
    ghJson.mockResolvedValue([{ number: 12, title: "Fix it", state: "OPEN", url: "https://github.com/o/r/pull/12", author: { login: "fotoflo" } }]);
    const r = await run("pr", { action: "list" });
    expect(ghJson).toHaveBeenCalledWith(["pr", "list", "--limit", "20", "--state", "open"], "/proj", expect.any(String));
    expect(said(r)).toContain("#12 Fix it [OPEN] by fotoflo");
  });

  it("names the repo when the thread gives one", async () => {
    ghJson.mockResolvedValue([]);
    await run("pr", { action: "list", repo: "aimhuge/weft" });
    expect(ghJson).toHaveBeenCalledWith(["pr", "list", "--repo", "aimhuge/weft", "--limit", "20", "--state", "open"], "/proj", expect.any(String));
  });

  it("reads one pull request", async () => {
    runGh.mockResolvedValue("#12 Fix it");
    const r = await run("pr", { action: "view", number: 12 });
    expect(runGh).toHaveBeenCalledWith(["pr", "view", "12"], "/proj");
    expect(said(r)).toBe("#12 Fix it");
  });

  it("creates a pull request with a title, and a body when there's one", async () => {
    await run("pr", { action: "create", title: "Fix it", body: "Because." });
    expect(runGh).toHaveBeenCalledWith(["pr", "create", "--title", "Fix it", "--body", "Because."], "/proj");
  });

  it("asks for the title before creating a pull request", async () => {
    const r = await run("pr", { action: "create" });
    expect(said(r)).toMatch(/title/i);
    expect(runGh).not.toHaveBeenCalled();
  });

  it("comments on and merges a pull request by its number", async () => {
    await run("pr", { action: "comment", number: 12, body: "Nice." });
    expect(runGh).toHaveBeenCalledWith(["pr", "comment", "12", "--body", "Nice."], "/proj");
    await run("pr", { action: "merge", number: 12 });
    expect(runGh).toHaveBeenCalledWith(["pr", "merge", "12", "--merge"], "/proj");
  });
});

describe("the issue tool", () => {
  it("lists, views, creates, comments on and closes issues", async () => {
    ghJson.mockResolvedValue([{ number: 3, title: "Broken", state: "OPEN", url: "https://github.com/o/r/issues/3" }]);
    expect(said(await run("issue", { action: "list" }))).toContain("#3 Broken");

    await run("issue", { action: "view", number: 3 });
    expect(runGh).toHaveBeenCalledWith(["issue", "view", "3"], "/proj");

    await run("issue", { action: "create", title: "New", labels: ["bug"] });
    expect(runGh).toHaveBeenCalledWith(["issue", "create", "--title", "New", "--label", "bug"], "/proj");

    await run("issue", { action: "comment", number: 3, body: "Fixing." });
    expect(runGh).toHaveBeenCalledWith(["issue", "comment", "3", "--body", "Fixing."], "/proj");

    await run("issue", { action: "close", number: 3 });
    expect(runGh).toHaveBeenCalledWith(["issue", "close", "3"], "/proj");
  });
});

describe("the release tool", () => {
  it("lists, views and creates releases", async () => {
    ghJson.mockResolvedValue([{ tagName: "v1.2.0", name: "Version 1.2.0", url: "https://github.com/o/r/releases/tag/v1.2.0", isDraft: false }]);
    const listed = said(await run("release", { action: "list" }));
    expect(listed).toContain("v1.2.0 Version 1.2.0");
    expect(listed).not.toContain("#?");

    await run("release", { action: "view", tag: "v1.2.0" });
    expect(runGh).toHaveBeenCalledWith(["release", "view", "v1.2.0"], "/proj");

    await run("release", { action: "create", tag: "v1.2.0", name: "Version 1.2.0", body: "Notes." });
    expect(runGh).toHaveBeenCalledWith(["release", "create", "v1.2.0", "--title", "Version 1.2.0", "--notes", "Notes."], "/proj");
  });
});

describe("the api and repo tools", () => {
  it("makes an API call with its method and path", async () => {
    runGh.mockResolvedValue('{"id":1}');
    const r = await run("api", { path: "/repos/o/r/releases", method: "GET" });
    expect(runGh).toHaveBeenCalledWith(["api", "--method", "GET", "/repos/o/r/releases"], "/proj");
    expect(said(r)).toBe('{"id":1}');
  });

  it("gives the path a leading slash when the thread leaves it out", async () => {
    await run("api", { path: "repos/o/r" });
    expect(runGh).toHaveBeenCalledWith(["api", "--method", "GET", "/repos/o/r"], "/proj");
  });

  it("sends a body on stdin, so it never appears in the process list", async () => {
    await run("api", { path: "/repos/o/r/issues", method: "POST", body: '{"title":"Hi"}' });
    expect(runGhWithInput).toHaveBeenCalledWith(["api", "--method", "POST", "/repos/o/r/issues", "--input", "-"], "/proj", '{"title":"Hi"}');
    expect(runGh).not.toHaveBeenCalled();
  });

  it("reads the repo's details", async () => {
    runGh.mockResolvedValue('{"nameWithOwner":"aimhuge/weft"}');
    await run("repo", {});
    expect(runGh).toHaveBeenCalledWith(
      ["repo", "view", "--json", "nameWithOwner,description,defaultBranchRef,stargazerCount,isPrivate,url"],
      "/proj",
    );
  });
});

describe("what a thread gets when GitHub isn't there", () => {
  it("answers with what went wrong instead of throwing", async () => {
    runGh.mockRejectedValue(new Error("The GitHub CLI isn't logged in. Run gh auth login."));
    const r = await run("pr", { action: "view", number: 1 });
    expect(r.isError).toBe(true);
    expect(said(r)).toMatch(/isn't logged in/);
  });
});

describe("on a Weft Worker", () => {
  it("says the connector is the worker's way in, and runs nothing", async () => {
    const onWorker = tools.githubMcpServer(() => "/proj", true) as unknown as { tools: Array<{ name: string; handler: Handler }> };
    const call = onWorker.tools.find((t) => t.name === "pr")!.handler({ action: "list" });
    const r = await call;
    expect(said(r)).toMatch(/connector/i);
    expect(runGh).not.toHaveBeenCalled();
  });
});
