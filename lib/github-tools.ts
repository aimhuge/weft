import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { attempt, text } from "./browser-shell";
import { repoArgs, runGh, runGhWithInput } from "./github-cli";
import { githubList, githubView } from "./github-cli-views";
import { onWorker } from "./worker-pane";

// GitHub for threads, through Weft's own `gh` (lib/github-cli.ts). A thread asks for a pull request, an
// issue, a release or an API call; Weft runs the CLI and hands back what it said. The thread needs no
// token, no network and no `gh` of its own — which is what Codex threads can't have (the sandbox has
// neither the keychain nor the network).

export const GITHUB_PROMPT = `Do GitHub work with the mcp__github__* tools, not with \`gh\` in Bash: Weft runs the GitHub CLI itself, so the tools work in a sandbox with no network and no keychain, and no sign-in token ever enters the thread. Use mcp__github__pr for pull requests (list, view, create, comment, merge), mcp__github__issue for issues, mcp__github__release for releases, mcp__github__api for any other GitHub API call, and mcp__github__repo for the repo's details. Each takes a --repo (owner/name) when the repo isn't the one this thread sits in.`;

const REPO = z.string().optional().describe("owner/name of the repo; defaults to the repo of this thread's folder");
const LIMIT = z.number().int().min(1).max(100).optional().describe("How many to list (default 20)");

// A worker's GitHub access goes through the connector, which signs a card in with the daemon's own token
// (docs/architecture/connectors.md). Weft's gh reads the keychain on the user's Mac, so here it would fail
// with a puzzling error; say so instead.
export const ON_WORKER = "These tools run Weft's own GitHub CLI, which reads the sign-in on the user's Mac. On a Weft Worker, GitHub goes through the connector: use `gh` in Bash (the card's own gh, signed in by the worker daemon), or ask the user to set the worker up.";

export function githubTools(cwd: () => string, worker = onWorker()) {
  const folder = () => cwd();
  const guard = () => {
    if (worker) throw new Error(ON_WORKER);
  };
  return [
    tool(
      "pr",
      "Pull requests: list them, read one, create one, comment on one, or merge one. Reads and writes happen through the GitHub CLI, so the thread needs no token of its own.",
      {
        action: z.enum(["list", "view", "create", "comment", "merge"]).describe("What to do with the pull request"),
        number: z.number().int().optional().describe("The pull request's number (for view, comment, merge)"),
        title: z.string().optional().describe("The title (for create)"),
        body: z.string().optional().describe("The body (for create, comment)"),
        base: z.string().optional().describe("The branch to merge into (for create, default: the repo's default branch)"),
        head: z.string().optional().describe("The branch with the changes (for create, default: the current branch)"),
        state: z.enum(["open", "closed", "merged", "all"]).optional().describe("Which pull requests to list (default open)"),
        draft: z.boolean().optional().describe("Create it as a draft (for create)"),
        repo: REPO,
        limit: LIMIT,
      },
      async ({ action, number, title, body, base, head, state, draft, repo, limit }) =>
        attempt(async () => {
          guard();
          const dir = folder();
          const at = repoArgs(repo);
          switch (action) {
            case "list":
              return text(await githubList("pr", dir, at, state ?? "open", limit));
            case "view":
              if (!number) throw new Error("Give the pull request's number to view.");
              return text(await githubView("pr", String(number), dir, at));
            case "create":
              return text(await createPr(dir, at, { title, body, base, head, draft }));
            case "comment":
              if (!number) throw new Error("Give the pull request's number to comment on.");
              if (!body) throw new Error("Give the comment's text.");
              return text(await runGh(["pr", "comment", String(number), ...at, "--body", body], dir));
            case "merge":
              if (!number) throw new Error("Give the pull request's number to merge.");
              return text(await runGh(["pr", "merge", String(number), ...at, "--merge"], dir));
          }
        }),
    ),
    tool(
      "issue",
      "Issues: list them, read one, create one, comment on one, or close one. The board's own issue sync reads them too, so a card can come from an issue (docs/architecture/github-tools.md).",
      {
        action: z.enum(["list", "view", "create", "comment", "close"]).describe("What to do with the issue"),
        number: z.number().int().optional().describe("The issue's number (for view, comment, close)"),
        title: z.string().optional().describe("The title (for create)"),
        body: z.string().optional().describe("The body (for create, comment)"),
        state: z.enum(["open", "closed", "all"]).optional().describe("Which issues to list (default open)"),
        labels: z.array(z.string()).optional().describe("Labels to add (for create)"),
        repo: REPO,
        limit: LIMIT,
      },
      async ({ action, number, title, body, state, labels, repo, limit }) =>
        attempt(async () => {
          guard();
          const dir = folder();
          const at = repoArgs(repo);
          switch (action) {
            case "list":
              return text(await githubList("issue", dir, at, state ?? "open", limit));
            case "view":
              if (!number) throw new Error("Give the issue's number to view.");
              return text(await githubView("issue", String(number), dir, at));
            case "create": {
              if (!title) throw new Error("Give the issue a title to create.");
              const args = ["issue", "create", ...at, "--title", title];
              if (body) args.push("--body", body);
              for (const label of labels ?? []) args.push("--label", label);
              return text(await runGh(args, dir));
            }
            case "comment": {
              if (!number) throw new Error("Give the issue's number to comment on.");
              if (!body) throw new Error("Give the comment's text.");
              return text(await runGh(["issue", "comment", String(number), ...at, "--body", body], dir));
            }
            case "close": {
              if (!number) throw new Error("Give the issue's number to close.");
              return text(await runGh(["issue", "close", String(number), ...at], dir));
            }
          }
        }),
    ),
    tool(
      "release",
      "Releases: list them, read one, or create one from a tag.",
      {
        action: z.enum(["list", "view", "create"]).describe("What to do with the release"),
        tag: z.string().optional().describe("The release's tag (for view, create)"),
        name: z.string().optional().describe("The release's name (for create)"),
        body: z.string().optional().describe("The release notes (for create)"),
        draft: z.boolean().optional().describe("Create it as a draft (for create)"),
        latest: z.boolean().optional().describe("Mark it as the latest release (for create)"),
        repo: REPO,
        limit: LIMIT,
      },
      async ({ action, tag, name, body, draft, latest, repo, limit }) =>
        attempt(async () => {
          guard();
          const dir = folder();
          const at = repoArgs(repo);
          switch (action) {
            case "list":
              return text(await githubList("release", dir, at, undefined, limit));
            case "view":
              if (!tag) throw new Error("Give the release's tag to view.");
              return text(await runGh(["release", "view", tag, ...at], dir));
            case "create": {
              if (!tag) throw new Error("Give the release's tag to create.");
              const args = ["release", "create", tag, ...at];
              if (name) args.push("--title", name);
              if (body) args.push("--notes", body);
              if (draft) args.push("--draft");
              if (latest) args.push("--latest");
              return text(await runGh(args, dir));
            }
          }
        }),
    ),
    tool(
      "api",
      "Any other GitHub API call: an endpoint with its method and path, like GET /repos/owner/name/releases. The path is relative to the API root; the body is JSON. The answer is the API's own JSON.",
      {
        path: z.string().describe("The API path, e.g. /repos/owner/name or /repos/owner/name/issues/12/comments"),
        method: z.enum(["GET", "POST", "PATCH", "PUT", "DELETE"]).optional().describe("The method (default GET)"),
        body: z.string().optional().describe("The request body, as JSON"),
      },
      async ({ path: at, method, body }) =>
        attempt(async () => {
          guard();
          const args = ["api", "--method", method ?? "GET", at.startsWith("/") ? at : `/${at}`];
          const out = body ? await runGhWithInput([...args, "--input", "-"], folder(), body) : await runGh(args, folder());
          return text(out || "(no content)");
        }),
    ),
    tool(
      "repo",
      "The repo's own details: its name, description, default branch, stars and open issues.",
      { repo: REPO },
      async ({ repo }) =>
        attempt(async () => {
          guard();
          const out = await runGh(["repo", "view", ...repoArgs(repo), "--json", "nameWithOwner,description,defaultBranchRef,stargazerCount,isPrivate,url"], folder());
          return text(out);
        }),
    ),
  ];
}

/** A new pull request. The branches and the draft flag are only passed when the thread gave them. */
async function createPr(
  dir: string,
  at: string[],
  parts: { title?: string; body?: string; base?: string; head?: string; draft?: boolean },
): Promise<string> {
  if (!parts.title) throw new Error("Give the pull request a title to create.");
  const args = ["pr", "create", ...at, "--title", parts.title];
  if (parts.body) args.push("--body", parts.body);
  if (parts.base) args.push("--base", parts.base);
  if (parts.head) args.push("--head", parts.head);
  if (parts.draft) args.push("--draft");
  return runGh(args, dir);
}

/** mcp__github__*. The folder is read when a tool runs, since a spare CLI only gets its card later. */
export function githubMcpServer(cwd: () => string, worker = onWorker()) {
  return createSdkMcpServer({ name: "github", version: "0.1.0", alwaysLoad: true, tools: githubTools(cwd, worker) });
}
