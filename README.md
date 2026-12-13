# Weft™

Weft is a board for researching, writing, creating, and building with AI agents. Each card is a conversation with a custom creation companion in the browser pane. Ask for an editor to mark up a draft, a page comparing sources, or video renderings, or even a prototype you can try before it builds the full thing. Save an editor you like as a mini app on the desktop rail. Reopen it tomorrow, or click its pencil to start a new card and change how it works.

![A card shows the conversation on the left and the burndown chart the agent drew on the right.](public/brand/faq/tour-open-card.jpg)
*A card shows the conversation on the left and the burndown chart the agent drew on the right.*

## Keep track of several (or dozens of ) threads

Start a Claude Code or Codex session in its own card. The board shows what’s running, which agents have a question for you, and what’s ready to review.

### Hand work to a teammate

On a shared project, a teammate can open your card, read the thread, and try the preview. If they take over a coding task and you accept, Weft pushes your changes to a branch. They get a new card in their checkout with the conversation and a brief on what’s left.

![The board groups work by status. Open a card in Needs you to pick up the conversation.](public/brand/faq/tour-board.jpg)
*The board groups work by status. Open a card in Needs you to pick up the conversation.*

## When the work gets technical

- Local development. Monitor the dev servers your cards start and open their previews. The project vault keeps API keys encrypted on disk. An agent can ask for a key by name. When you approve a command, Weft passes the value directly to that process and masks it in the output returned to the agent. Team invitations can include selected project vaults. Your own Macs can open shared vaults through iCloud Keychain on a provisioned build, or by confirming the new Mac by email. A computer sent a vault for a repo it has never cloned sets it up in one step: Weft clones the repo, brings in its secrets, writes .env.local and opens the repo's own welcome with a first card ready to run it. Each shared vault shows who has it: which computers hold its key, whose they are, and whether each has accepted it. Settings → Secrets lists your vaults and opens one at a time, and Settings search finds a vault by project, repo or secret name.
- Code review. Run tests, lint, and type checks as part of a card’s wrap-up workflow.
- Remote workers. Run a task on another machine. Stream its iOS simulator or Android emulator over WebRTC and interact with the app from your laptop.

## Try it

[Try the editor, telescope comparison, and shot list in your browser](https://weft.zip/#workspace-demo).

[Download for Mac](https://weft.zip/download) · [Download for Windows](https://weft.zip/download/windows)

1. Open a project folder and add a card for your task.
2. Choose an agent, such as Claude Code or Codex, or bring your own key for a supported provider through Goose, and give it a question to explore or something to make. Try comparing two sources, then introduce a third. The research workflow updates the answer, citations, and open questions on the same page.
3. Watch the board for cards that need your input. When a card reaches Review, read the draft or try the prototype, then give feedback in the same thread.

## Run from source

```sh
git clone https://github.com/aimhuge/weft.git
cd weft
pnpm install
pnpm desktop
```

[Full user guide](GUIDE.md) · [Architecture guide](docs/architecture/MAP.md) · [Contributing](CONTRIBUTING.md) · [License](LICENSE)
