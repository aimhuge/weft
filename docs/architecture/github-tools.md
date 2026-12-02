# GitHub tools for threads

Status: built 2026-12-02. A thread does its GitHub work through `mcp__github__*`, not through `gh` in Bash.

## What a thread sees

A thread that needs to work on a pull request, an issue, a release, or any other GitHub API call uses five
tools:

- `mcp__github__pr` — list, view, create, comment, merge.
- `mcp__github__issue` — list, view, create, comment, close.
- `mcp__github__release` — list, view, create.
- `mcp__github__api` — any other GitHub API call, by path and method.
- `mcp__github__repo` — the repo's own details: name, description, default branch, stars, open issues.

Every tool takes an optional `repo` (`owner/name`) for a repo other than the one the thread sits in, and the
list actions take a `limit` (default 20). The output comes back as plain text: a list of pull requests reads
as one block per item — its number, title, state, author and URL — so the thread can act on what it sees
without asking again. A release is named by its tag rather than numbered.

Nothing is asked of the user and nothing is printed to the thread that could leak a sign-in: the thread never
holds a token, never runs `gh` itself, and never needs the network.

## Why Weft runs `gh`, not the thread

A thread can't run `gh` reliably, and the reason isn't the CLI:

- **A sandbox has no network.** Codex runs under a macOS Seatbelt sandbox whose outbound network is off unless
  the project opts in (`sandbox_workspace_write.network_access`), which is never on a worker and never on in
  `read-only` mode. `gh` can't reach api.github.com.
- **A sandbox has no keychain.** `gh` keeps its token in the macOS keychain; `~/.config/gh/hosts.yml` only
  points at it. Inside the sandbox there's no `securityd`, so `gh auth status` answers *"The token in default is
  invalid"* even though the same command works in a normal shell on the same Mac.

Neither is fixable from inside the thread. So Weft lends the capability instead of the credential: Weft's own
server process already runs `gh` successfully in eight-plus places (`lib/github-issues.ts`, `lib/github-status.ts`,
the drawers), where the keychain is readable. The thread asks; Weft runs `gh`; the text comes back. The token
stays in the keychain, where it has always been, and never enters the thread's context or its transcript.

This works for every backend, because it's an MCP server and not a CLI: Claude Code and puku get it in-process,
Codex over the existing HTTP MCP bridge (`lib/mcp-bridge.ts`), Goose and Antigravity the same way.

## The credential refusal

`gh` can print the user's token: `gh auth token`, `gh auth status --show-token`, `gh auth git-credential`,
`gh config get oauth_token`. Weft already refuses those in a thread's Bash (`lib/secret-guard-credentials.ts`),
so a thread can't ask for the token that way. The same guard is applied here, in `ghCredentialRefusal`, before
the process is spawned at all — a thread that asks `mcp__github__api` for a token-printing path gets the
guard's own wording back, and `gh` never runs. The refusal is the same message a Bash attempt gets, so a
thread can't tell the two paths apart.

## On a Weft Worker

A worker's GitHub access goes through the **connector**: `scripts/worker-bin/gh` is a wrapper that gets a
per-card token from the worker daemon and signs the call in with it (docs/architecture/connectors.md). Weft's
own `gh` is the wrong path there — it reads the keychain on the user's Mac, and the Mac's repo isn't the
worker's.

So on a worker the tools say so and run nothing: `mcp__github__*` answers that GitHub goes through the
connector, and points at `gh` in Bash (the card's own gh, signed in by the daemon). The GitHub prompt is
dropped from a worker's system prompt (`groupWorks("github")` is false in `lib/worker-tools.ts`), and
`WORKER_TOOLS.github` backs it with a PreToolUse deny, so a worker is never left guessing.

## Rules

- **The token never enters the thread.** Not in the output, not in the arguments, not in an error.
- **Credential-printing subcommands are refused before the process starts.**
- **The tools answer, they don't throw.** A failed `gh` comes back as an error result with what went wrong
  (*"The GitHub CLI isn't logged in. Run gh auth login."*), not as an exception the thread has to interpret.
- **A worker never runs Weft's `gh`.**
- **The folder is read when a tool runs**, not when the server is built, since a spare CLI only gets its card
  later.

## Pieces

- `lib/github-cli.ts`: `runGh` (the `gh` runner — `execFile`, no shell, a 60s timeout), `ghCredentialRefusal`
  (the guard's verdict on `gh` arguments), `ghFailure` (the readable wording for what went wrong), `repoArgs`
  and `ghJson`.
- `lib/github-cli-views.ts`: `describeItems` (how a list reads to a thread) and `githubList` / `githubView`.
  Split out so both files stay under the 300-line cap.
- `lib/github-tools.ts`: the `github` MCP server — `githubTools` and `githubMcpServer`, plus `GITHUB_PROMPT`,
  the line that tells a thread to use these tools and not `gh` in Bash.
- `lib/weft-mcp.ts`: the server is handed to every backend's thread (not the copilot, which runs the board).
- `lib/weft-prompts.ts`: `GITHUB_PROMPT` is a pinned prompt, so editing it flips `pinnedPromptsHash()` and
  idle sessions pick the new one up.
- `lib/worker-tools.ts`: `WORKER_TOOLS.github`, the worker's capability map for GitHub.

## Later

- **Write from a thread with a review step.** Today a thread can merge and close on its own; a card that
  does something irreversible to a repo may want to park for the user first.
- **Comments and reviews.** `mcp__github__pr` comments on a pull request; reviewing one (a body, a state,
  a line comment) is not there yet.
- **Run a workflow, read a check.** `mcp__github__api` can reach any endpoint, but nothing reads a check's
  result and says so in the thread.
