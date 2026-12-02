import { ghJson, runGh } from "./github-cli";

// How a list of pull requests, issues or releases reads to a thread: one per block, with its number,
// title, state, author and URL, so the thread can act on what it sees without asking again.

export interface GhListItem {
  number?: number;
  title?: string;
  state?: string;
  url?: string;
  author?: { login?: string };
  // A release, which is named by its tag rather than numbered.
  tagName?: string;
  name?: string;
  isDraft?: boolean;
  isPrerelease?: boolean;
}

/** The repo's pull requests, issues or releases, as a readable list. */
export function describeItems(items: GhListItem[]): string {
  if (!items.length) return "Nothing to show.";
  return items
    .map((item) => {
      const who = item.author?.login ? ` by ${item.author.login}` : "";
      const state = item.state ? ` [${item.state}]` : "";
      const label = item.number !== undefined ? `#${item.number} ${item.title ?? "(untitled)"}${state}` : `${item.tagName ?? "?"} ${item.name ?? ""}${item.isDraft ? " [draft]" : ""}${item.isPrerelease ? " [prerelease]" : ""}`;
      return `${label}${who}\n${item.url ?? ""}`.trim();
    })
    .join("\n\n");
}

/** Lists a repo's pull requests, issues or releases. */
export async function githubList(kind: "pr" | "issue" | "release", dir: string, at: string[], state?: string, limit?: number): Promise<string> {
  const args = [kind, "list", ...at, "--limit", String(limit ?? 20)];
  if (state) args.push("--state", state);
  // A release has no number; it is named by its tag.
  const fields = kind === "release" ? "tagName,name,url,isDraft,isPrerelease,publishedAt" : "number,title,url,state,author,createdAt,updatedAt";
  const items = await ghJson<GhListItem[]>(args, dir, fields);
  return describeItems(items);
}

/** One pull request or issue, as gh prints it. */
export async function githubView(kind: "pr" | "issue", number: string, dir: string, at: string[]): Promise<string> {
  return runGh([kind, "view", number, ...at], dir);
}
