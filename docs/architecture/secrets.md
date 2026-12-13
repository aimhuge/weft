# Secrets

Status: steps 1 (guardrails) and 2 (device key and local vault) built 2026-10-11; step 3 (agent tools, dev-server
injection, redaction) built 2026-10-12 except `request` and values for HTTP requests; the rest is design.

Weft keeps two kinds of secrets apart:

- **Weft's own**: the Supabase service-role key, the database password, the GitHub OAuth client
  secret. They live only on the server side (Supabase and the host's environment) and never ship in the
  desktop app. The app carries only the publishable key (`lib/account.ts`); row-level security guards the data.
- **Yours**: your projects' `.env.local` values and their Vercel environments. Weft keeps them in its own
  vault, end-to-end encrypted, so they can be shared with a team later without Weft's servers ever
  reading them, and pushes them to Vercel from your machine.

## The one rule

A secret's **value** never enters an agent's context. Once a thread has seen a value, it's in the model
request, in `~/.claude/projects/*.jsonl` and `~/.weft/threads/` (plaintext, forever), in the search index,
and possibly in pane pages, review tours and commits. Threads work with **names**; Weft puts **values**
in at the edge: a dev server's environment, a Vercel API call.

## Keys (built for teams from day one)

Envelope encryption, the same shape as 1Password or Bitwarden. Working solo is a one-member team:

```
device keypair (X25519)     private key in the macOS Keychain via Electron safeStorage; public key in Supabase
        │ wraps (sealed box)
vault key (256-bit, random) one per vault, versioned; a "grant" row holds it wrapped for each member device
        │ encrypts (XChaCha20-Poly1305, AAD = vault id + name + environment + key version)
secret values               ciphertext rows in Supabase, never plaintext anywhere off your machine
```

- **A vault per project**, identified by its GitHub repo (`owner/name`, read from `git remote`).
  Because sign-in is GitHub, a teammate who clones the same repo finds its vault.
- **Adding a device or a teammate**: a device that already has a grant wraps the vault key to the new
  device's public key. Supabase only hands over public keys, so the new key's fingerprint is shown on both
  screens to compare (trust on first use, like Signal's safety numbers). Otherwise a compromised server could
  slip in its own key.
- **A recovery key** (shown once, for a password manager or paper) gets its own grant, so losing every
  device doesn't lose the vault.
- **Removing someone**: rotate the vault key (new version, re-encrypt, re-grant everyone else) **and** list
  every secret they could read as "rotate at the provider". They had the plaintext; no re-encryption takes
  that back.
- Crypto via `libsodium-wrappers` (sealed boxes, XChaCha20), not hand-rolled on `node:crypto`.

## Tables (Supabase, all with row-level security)

| table | holds | who can read |
|---|---|---|
| `devices` | user, name, public key, revoked_at | members of a shared vault (public keys only) |
| `teams`, `team_members` | team, user, role (owner/admin/member) | members |
| `vaults` | team or personal owner, repo, current key version | members |
| `vault_grants` | vault, device, key version, wrapped key | that device's user only |
| `secrets` | vault, name, environment (development/preview/production), ciphertext, nonce, key version, version, updated_by | members (ciphertext only) |
| `secret_events` | vault, name, actor, action, time: append-only, no values | members |
| `vercel_links` | vault ↔ Vercel project and team id (no token) | members |

RLS decides who can fetch ciphertext; encryption decides who can read it. Supabase never holds a key that
opens a vault. Writes use a `version` column for optimistic concurrency, so two people editing the same
secret get a conflict instead of one silently overwriting the other.

## Where code runs

- **Electron main process** holds the device private key, unwraps vault keys and decrypts. The board talks
  to it over IPC (`electron/preload.cjs`). Plaintext never goes through a Next API route.
- **The Next server's environment reaches every agent**: `cliEnv()` (`lib/env.ts`) copies `process.env`
  into each CLI, minus Weft's own `WEFT_SHELL_*` keys, anything named like a secret (`*_KEY`, `*_TOKEN`,
  `*_SECRET`, `PASSWORD`, `*_DSN`, `DATABASE_URL`…) and any value shaped like a key (`lib/secret-detect.ts`).
  `ANTHROPIC_*` and `PUKU_*` stay, since the CLIs sign in with them. A command that needs a value gets it
  from the vault through `mcp__secrets__run`.
- **The control server's token isn't in any env.** Main writes it to `~/.weft/shell-token` (0600, new each
  launch, deleted on quit; `electron/shell-token.cjs`) and the server reads it from there (`lib/shell-token.ts`).
  An env is readable by any process of yours (`ps eww`); the file sits behind the secret guard like a `.env`.
- **Dev servers** (`lib/devserver.ts`) get the vault's development values in their env; agent shells don't.
- **Vercel push** runs on your machine with your own Vercel token (Keychain). The ▲ drawer lines the vault's names up
  with the linked project's (on Vercel, vault only, Vercel only, per environment), and every push is its own Touch ID,
  from the drawer or from a thread (`mcp__secrets__push_to_vercel`); the value goes from the vault to Vercel inside main
  (docs/architecture/vercel.md).
  The 🔐 drawer shows the same link on each vault (`components/VaultVercel.tsx`): the project, how many values are
  still to push, and **Push to Vercel** (Push all, one Touch ID); nothing for a folder that isn't linked.

## Where you find it: the left rail

The vault is a 🔐 icon on the left rail (`SideRail` in `components/LibraryRail.tsx`), under ★ and 🏷 and separated by a
divider. It adds no new row: its count badge carries the nudges ("3 missing", or a dot when `.env.local`
holds values not yet imported). It opens the same drawer the library uses (sliding out from under the board, which
lies on it as a sheet), with every board project's vault. A project filter at its top follows the top bar's project;
picking another there holds until the top bar's project changes (`vaultFilter` in `lib/vault-view.ts`). Under it a
search box (`components/VaultSearch.tsx`, `lib/vault-search.ts`) keeps the secrets whose name or blank hint holds every
word typed, and hides the projects with no match; Escape clears it. The
rail's badge counts the top bar's project only.

- **The drawer**: names grouped by environment (development / preview / production), masked tails, an
  Add button (also Shift+`S` and the palette's "Add a secret": `addSecret()` in `lib/use-vault.ts` opens the drawer and the drawer's `onSecretAsk` taker opens the form on the first vault shown, once it has loaded) (name, environment and a hidden value, typed into the board and sent once to main, so projects
  with no `.env` file get a vault too), ✎ / Change Value… / Fill in for a new value, with the environments left open (`Editing.from` is where it started: tick others to save it there too, untick `from` to move it, the old copy removed after the new one is written; a blank moves with no value; `saveLabel` says Save, Move to … or Save to N environments), Copy to <project> in the right-click
  menu (one item per other project, since menus have no submenus; main decrypts and re-encrypts across, so
  the value never reaches the board), a 🎲 in the form's value field (`components/SecretValueField.tsx`) that fills in `randomSecret()` from `lib/random-secret.ts` (40 letters and digits from `crypto.getRandomValues`, rejection-sampled), an Import button, a Vercel diff ("2 not on preview"), and, once teams arrive, members and the event log.
- **Revealing or copying a value asks for Touch ID** (`systemPreferences.promptTouchID`); the drawer
  locks again after a few idle minutes.
- **The vault's IPC bridge goes only to the board window**, never to browser-pane pages
  (`electron/browser-pane.cjs`): pane pages are agent-driven and can be any site.

## The drawer and Settings → Secrets

Built 2026-11-05, after the drawer had gathered about fifteen features and read as a wall. The split: **the 🔐 drawer
is for using secrets, Settings → Secrets for managing them.**

- **The drawer** (`components/VaultDrawer.tsx`, `components/VaultSection.tsx`): the project picker and search, each
  vault's name with **+ Add** and **⚙** (Settings → Secrets on that vault), one status line
  (`components/VaultStatusLine.tsx`, `lib/vault-status.ts`: "Shared with Acme · 2 computers have it · 1 waiting" (the
  count opens Who has it, with Send to…; "key v2" while it can't be read), "Shared with Acme · 3 only on this Mac · Push" (Push runs in place, teams-vault.md#joining-a-shared-vault), "On this Mac only · Share…",
  "1 Mac asks to join · Review", "Your team shares this vault · Ask to join", why there's no join), the ▲ Vercel line
  with **Pull** and **Push** (first-class, `components/VercelDriftActions.tsx`), the `.env` nudge with Import all,
  **To fill in · N** and the values. The status line's action opens Settings → Secrets on the vault.
- **Settings → Secrets** (`components/SettingsSecretsPage.tsx`, read through `lib/use-board-vaults.ts`). Since
  2026-12-13 it is **a list, then one vault**: `components/VaultList.tsx` (`lib/vault-list.ts`) shows one compact row per
  board project's vault (project name, repo, secret count, who it's shared with, how many computers have it, ⚠ blanks),
  and a row opens that vault alone, with **← All vaults** to go back. The open vault is one `components/VaultManage.tsx`
  card: counts, **Sharing** (Share… with the consent dialog, Ask
  to join and Open shared vault, the Macs asking with Approve, why there's no join, the recovery key through
  `components/VaultRecoveryButton.tsx`), **Who has it** with **Send to…** beside it (`components/VaultHolders.tsx`,
  teams-vault.md#who-has-it), **Env files** (Import… with its preview in place, `components/VaultImportFor.tsx`;
  Locate…; whether Weft writes `.env.local`), the shared vault's **Event log**, and the **Keychain access** log (moved
  from Security). Every control is the drawer's old one on the same bridge, so nothing new sees a value.
- **Getting there**: `openSecretsSettings(vaultId)` in `lib/secrets-settings.ts` remembers the page and the vault and
  fires `weft:open-settings`, which `useMenuBridge` (`lib/board-menu-bridge.ts`) turns into the board's Open Settings;
  the page opens that vault (`useOpenVault`; a second ask while the page is open moves to it through
  `weft:secrets-focus`). A `weft://secrets?repo=…&share=1` link and a project's right-click **Share Secrets…** land
  there too, with Share… up (`lib/vault-ask.ts`). **Secrets…** on that menu still opens the drawer: it's for using them.
- **Settings search** (`components/SettingsSearch.tsx`) finds vaults too (`lib/settings-search-vaults.ts`, read once the
  box is first used by `lib/use-search-vaults.ts`): by project or repo, by a secret's **name** (never a value or its
  tail), and by the sharing words (share, who has, devices, computers, send). A hit says why it matched ("Has
  STRIPE_SECRET_KEY", "Shared with AimHuge: who has it, Send to…") and opens that vault on Settings → Secrets.

## Importing `.env` files

Most projects already have their secrets in `.env.local`, so that's how a vault gets started.

- **Main reads the file**, not an agent: `fs` plus a dotenv parser in Electron main, so values go from the
  disk straight into the vault. It handles quotes, multiline values, `export` prefixes, and stores
  `${VAR}` references as written.
- **The file name sets the environment**: `.env.local` and `.env.development.local` → development,
  `.env.production.local` → production. `.env` holds shared defaults (often committed); it's offered but
  left unticked. `.env.example` brings in **names only**, which show as "missing" until filled.
  Monorepos: scan `apps/*` and `packages/*` too.
- **Preview before anything is written**: each name, masked tail, and new / same / differs from the vault,
  each with a checkbox. `NEXT_PUBLIC_*` gets a "public" tag (it ends up in the browser bundle anyway).
  Files written by `vercel env pull` (`# Created by Vercel CLI`) skip short-lived values like
  `VERCEL_OIDC_TOKEN`.
- **Nudge**: a dot on the rail's 🔐 when a project has a `.env.local` that isn't in the vault; the drawer says "Found 14 secrets in
  .env.local: move them into the vault?"
- **Committed file?** If git tracks the `.env` file (`git ls-files`), warn loudly: those values are in
  history, so rotate them at the provider instead of just importing.

### Found elsewhere: copies, worktrees and Locate…

A project's values often live outside its folder: a second checkout beside it (`~/dev/weft-build` next to `~/dev/weft`),
a git worktree, or a file kept somewhere else entirely. `electron/env-sources.cjs` finds them, in main:

- **Nearby, found every scan**: sibling folders whose name is the project's plus a separator (`weft-build`, `app.old`,
  either way round) and the repo's worktrees (read from `.git/worktrees/*/gitdir`, from either side), at most 12, never
  Weft's own pool in `~/.weft/worktrees`. Only their valued files count: a copy's `.env.example` isn't this project's list.
- **Locate…** (the vault's header and the import preview): main's own file dialog, hidden files shown. Any file name
  works (`prod.env` feeds development; `.env.production.local` still says production). A file with no `NAME=value` line
  isn't kept, so a stray pick never becomes a source. Picks are remembered per vault in `~/.weft/env-sources.json`
  (mode 0600, paths only) and logged as `locate` in the audit log.
- **Still main's choice, never the board's**: the board can't name a path; importPicks reads only files main found, so
  `../../etc/passwd` is still refused.
- **In the preview** they're their own groups, by path from the project (`../weft-build/.env.local`). A row starts
  ticked only when the vault has no value for it and nothing nearer does (the project's own file, then the first file
  elsewhere), so a stale copy never overwrites. git's tracked check runs on the project's own files only.
- **In the nudge** they count only names the vault holds no value for (blanks included), so a stale copy can't nag.
  The nudge carries **Import all**: the preview's ticked rows with no preview (`lib/vault-locate.ts`), and a toast
  naming the files and what's left to review.
- **The intake never takes them in** with no click (`electron/vault-intake.cjs`): they're the nudge's to offer, and
  their names still become blanks.

### Project intake: taken in when a project opens

Picking a project on the board (or the saved one coming back on reconnect) runs an intake in the background,
off the start-a-card path (`lib/use-board-view.ts` → `POST /api/projects/intake` → `lib/project-intake.ts`). It
runs once per folder until HEAD or a root `.env*` file's mtime changes, and remembers in `~/.weft/intake.json`
what it offered, so a secret or blank you remove never comes back.

- **`.env*` in with no click** (`electron/vault-intake.cjs`, `POST /secrets/intake` on the control server): the
  import preview's ticked rows whose status is **new**. A value that differs from the vault's stays the nudge, `.env`
  defaults stay unticked, and a file git tracks is never imported: the toast says to rotate its keys instead.
- **The names the code reads** (`lib/intake-scan.ts` `envReads`: Node's and Vite's env objects, Python's
  `os.environ` and `os.getenv`, Deno's `env.get`) and the names `.env.example` lists become blanks, at most 25.
  A name counts when it's key-shaped (`KEY`, `SECRET`, `TOKEN`, `DATABASE_URL`…), or a known provider's and
  URL- or id-shaped. Platform names (`NODE_ENV`, `VERCEL_URL`, `GITHUB_SHA`) and names the code sets itself are
  left out. Each blank gets a hint with the provider's page (`lib/provider-hints.ts`) and the file that reads it.
- **Webhook routes** become 🪝 blanks (docs/architecture/webhooks.md#found-by-the-intake).
- **The intake screen** (`components/IntakeDialog.tsx`, opened through `lib/intake-open.ts`) lists what happened by
  name, never a value: what moved and from which file, each blank with its provider link, each webhook's route, and any
  committed file to rotate. **Later** and **▶ Get it running** are its only buttons. The second
  starts a card (`lib/intake-run.ts`) whose prompt carries everything the intake left: install the dependencies, get
  each blank's value through `mcp__secrets__ask_add` with the provider page in the pane, start the dev server with
  `mcp__devservers__start`, and walk through rotating any committed file. It asks for Touch ID at most once: one
  `request_access` grant covers the dev server, runs and fills, and the prompt rules out `set_value`, Vercel pushes and
  the webhook relay, which each ask again, so webhooks are listed for later. Earlier
  versions had Open 🔐 / 🪝 and "Set it up in a thread"; one card that ends with the app running replaced them. It only comes up when the intake took something in, and a hint's link closes it
  first, since the native pane hides under any dialog.

### After import: the file stays, managed by Weft

`next dev`, Prisma, the Supabase CLI and scripts you run yourself all read `.env.local` directly;
injecting values only reaches processes Weft starts. So the vault stays the source of truth and
**Weft writes `.env.local` back out** with a `# Managed by Weft` header (gitignored, mode 0600, agents
denied). A file watcher notices hand edits and offers "Import changes", so editing the file still works.
(Decided 2026-10-11: keep the file. A no-file "strict mode" is out of scope for now.)

## What agents get

- `mcp__secrets__list` (built): names, environments and whether each is missing, for the card's folder or another
  project by path. Never values, not even tails.
- `mcp__secrets__fill_field(name, selector, environment?, project?)` (built): Electron main types the value into a
  field on the card's pane page. The thread never sees it. How:
  - `lib/secret-tools.ts` calls the pane's control server (`POST /secrets/fill`); `electron/pane-secrets.cjs` refuses
    anything but https, then asks `vault.useFor()`.
  - `useFor` asks for Touch ID ("let a thread type NAME (owner/repo) into site"). Approvals are their own, one per card,
    site and vault, open for `UNLOCK_MS` from the last use: the drawer being unlocked never lets a thread in, and a yes for
    one site never covers another. Lock clears them.
  - The pane types the value (`electron/pane-actions.cjs`, finding the field the one way the agent tools do, `electron/pane-element.cjs`),
    masks the field with `-webkit-text-security` so screenshots
    don't show it, and `read_page` swaps the value for `‹NAME›` in the page's text and title.
  - The tools are trusted (`isTrustedTool`): Touch ID is the one yes, with no permission prompt before it.
  - Limits: a page's own script can still read a field it was given (that's what the field is for), so the https rule
    and the site in the Touch ID prompt are the guard against a thread filling a page it controls.
- `mcp__secrets__ask_add(name, environment?, project?)` (built): a key the thread is blocked on right now. The name goes
  in as a blank, and the thread shows an input for it in place of the tool call (`components/SecretAskInput.tsx`): the
  name, its environments and a hidden value field with the cursor in it, so the user pastes the value where they're
  already reading (a drawer would open behind the thread panel). **Add to vault** hands the value to main through the
  board's own `vault.set` IPC, then sends the thread "I added NAME (env) to the 🔐 vault." as the user's message; once
  the vault holds it the input folds to a ✓. The thread is told to end its turn after the call and wait for that message.
  Several asks in one thread fill in together (`components/SecretAskBatch.tsx`, `lib/secret-ask-batch.ts`): every input
  stays open, Add (or Enter in any of them) takes every filled one, a repeated ask for the same key and environment folds
  with it, and the thread gets one message naming every key only once none is left open, so its next turn doesn't wake
  while the user is still pasting. **Tell Claude now** sends it early, for a key the user means to skip.
  `lib/runner-turn.ts` marks the tool item with `ask` (`secretAskOf` in `lib/vault-view.ts`), `groupThread` keeps it out
  of the folded tool run, and `ThreadEntries` draws it. `fill_field` and `run` put every missing name in as a blank and
  point the thread at `ask_add`. `lib/secret-ask.ts` posts `POST /secrets/ask-add` (`askAdd` in `electron/vault-routes.cjs`), which only adds the blank.
  A name that already has a value in that environment keeps it (`addBlanks` never clears one, and clearing a value
  without Touch ID would be a delete): the route answers `{ filled, label }` and the thread hears "NAME already has a
  value… nothing changed", pointing it at `set_value` with `replace: true` (`filledAskText`) instead of claiming a
  blank the user can't fill. The input in the thread folds to a ✓ straight away, since the vault holds a value. Outside
  the board window (no vault bridge) the input says to use 🔐 on the rail. No value passes through the thread either way.
- `mcp__secrets__add_blank(names[], hint?, environment?, project?)` (built): the default for a key a thread needs
  but isn't blocked on. The thread calls this as soon as it knows the name (with a hint for where to get the
  value: the dashboard path plus its direct https link, up to 400 characters), keeps going with what doesn't need the value, and the user fills the blanks in from 🔐 on the rail
  when they're ready — a name already filled in keeps its value. Nothing opens; the value never comes back.
  Posts `POST /secrets/add-blank` (`electron/vault-routes.cjs`); main calls `vault.addBlanks(folder, names, [env], { source, hint })`
  (`electron/vault.cjs`). The drawer's `SecretRow` (`components/SecretRow.tsx`) shows a visible **Fill in** button on
  every blank row with the hint under the name, wrapped to two lines with all of it in the tooltip: the name wraps after an underscore (`<wbr>`) instead of
  being cut off, and every https link in the hint (`hintParts` in `lib/hint-links.ts`) opens in the browser pane
  (`lib/open-in-pane.ts`, falling back to the system browser), where the user is signed in. Every blank in a vault,
  across environments, sits in one **To fill in · N** list above the values (`components/VaultBlanks.tsx`,
  `lib/vault-blanks.ts`), folded to its header when the vault has values and more than three blanks, open while
  searching or filling one in. A blank says where the same name already has a value ("set in production"), or its
  environment when that isn't development; the Fill in button is its only other mark. A row's 🗑 shows on hover, like
  change, reveal and copy (2026-11-05, after a vault of 20 blanks opened on a wall of Fill in). The rail's badge counts
  them, and the plain Add form's button reads **Add blank / Add N blanks** with the same flow. Older shells without
  `addBlank` keep the "type a value" form.
- `mcp__secrets__set_value(name, value, environment?, replace?, project?)` (built): a value the thread generated or got
  itself (a 32-byte signing secret, a webhook secret it made up, the price ids it just created in a Stripe sandbox).
  Posts `POST /secrets/set` (`electron/vault-routes.cjs`); its `fillBlank` adds a name that isn't in that environment
  (`added`), fills a blank, and answers `filled` for a name that already has a value unless the call passes
  `replace: true` (only a real `true`), so a thread never overwrites a value by accident. Each asks Touch ID every time
  through `vault.confirm` (never the thread unlock cache: it's a write), and the prompt says which it is: "let a thread
  add NAME (owner/repo, env)", "…set NAME (owner/repo, env)" or "…overwrite the production value of NAME (owner/repo)
  with a new one"; neither value is ever in it. It stores through `vault.setValue`, ciphertext in a 0600 file, touching
  only that environment. The answer is `{ ok, added? | replaced?, label }` and the thread is told "Added / Set / Replaced
  the value of NAME … (env)"; the value is never echoed or logged. It did pass through the thread's context once, as the tool's input, since the
  thread made it: keys the user gets from a provider stay blanks for them to fill in.
- `mcp__secrets__set_values(secrets[{name, value, environment?, replace?}], environment?, project?)` (built): the same
  writes as `set_value`, several at once under **one** Touch ID, because a thread setting a project up used to raise a
  prompt per generated secret (the user asked for them grouped). `lib/secret-set-many.ts` posts `POST /secrets/set-many`;
  `fillMany` in `electron/vault-routes.cjs` plans every entry the way `fillBlank` does (add, fill a blank, overwrite only
  with a real `replace: true`, otherwise left alone as `filled`), refuses a bad list before any prompt (empty, over 20,
  a nameless or valueless entry, the same name and environment twice), and asks `vault.confirm` once: "let a thread
  store 4 secrets in owner/repo: add NEW (development), NEW (production); set BLANK (development); overwrite PRICE
  (production) with new values". A batch with one write keeps `set_value`'s own wording, and one where every name is
  already filled asks nothing. A no writes nothing. Then each goes through `vault.setValue` (its own audit line and
  managed `.env.local` refresh). The answer is names only, `{ ok, label, added, set, replaced, filled }`, and the thread
  is told what happened to each and how to overwrite the ones left alone. The same grouping covers several webhooks'
  relay secrets: `vault.sendValues(folder, names, env, reason, send)` is `sendValue` for several names under one
  prompt, nothing asked or sent if any name has no value (docs/architecture/webhooks.md).
- `mcp__secrets__run(command, why, names, environment?, cwd?, timeout_seconds?, project?)` (built): a command with vault
  values in its env, for a thread that never sees them. The motivating case: `DATABASE_URL` is in the vault and a thread
  runs `npm run job` or a migration.
  - The Next server (`lib/secret-run.ts`) checks the command (`lib/secret-command.ts`) and splits it into argv; it never
    holds a value. One plain command only: anything a shell would read outside single quotes (`|`, `>`, `;`, `&&`, `$VAR`,
    `$(…)`, backticks) is refused, since main runs it with no shell. Also refused: shells and `eval`, wrappers that run
    another command (`env`, `sudo`, `xargs`), env dumps (`printenv`), network tools (`curl`, `wget`, `nc`, `ssh`), inline
    code (`node -e`, `python -c`, `perl -pe`, `awk`, `npx -c`), and setting a vault name on the command line.
  - For `npm run X` (and `pnpm`, `yarn`, `bun run`) it reads `package.json` so the approval shows what really runs,
    with `preX` and `postX`.
  - Electron main (`electron/secret-run.cjs`) gets the values (`vault.valuesFor`, main only, never over IPC) and asks:
    a dialog (`electron/approval-window.cjs`) naming the asking card by its title, the thread's own one-line `why`, the
    command, the folder, the script and the names (Cancel / Allow for 1 hour / Always allow), and Touch ID. The window starts
    Touch ID as it opens (`settle()` in `approval-window.cjs`), so a touch on the sensor alone is Allow for 1 hour; a click on
    Always allow or Allow for 1 hour waits for that same touch, and a cancelled prompt leaves the buttons, which ask again.
    Nothing is allowed without Touch ID passing where the Mac has it. The title and
    `why` are only shown, never part of a remembered rule; a dev server's approval names its card too.
    *Always allow* is a rule in the data folder's `vault/run-rules.json` (`electron/run-rules.cjs`), sealed with
    safeStorage so a thread can't write one. It pins the vault, environment, folder, exact command and a hash of the
    script, and covers those names or fewer, so a thread editing the script makes it ask again. A `run` rule also
    pins a fingerprint of the folder's tree (`treeFingerprint`: HEAD, `git diff HEAD`, untracked files' bytes), so
    editing any code the script runs makes it ask again too, and outside a git repo Always never holds. `dev` rules
    don't pin the tree, so a dev server restarting while you edit doesn't re-ask.
  - Main spawns argv detached with no shell, its own env minus `WEFT_SHELL_*`, plus the values; a timeout
    (default 2 minutes, at most 10) sends SIGTERM to the process group, then SIGKILL. Output is redacted
    (`electron/secret-redact.cjs`), then cut to the last 20,000 characters, and comes back with the exit code.
- Redaction (`electron/secret-redact.cjs`, built): each value and the forms programs print it in, swapped for
  `‹NAME›`: as written, JSON-escaped, URL-encoded (`%20` or `+`, either hex case), base64 and base64url, including
  base64 of the value inside a longer string (the three byte alignments); and, since the vault pentest of
  2026-10-28, hex (plain, `0x`-prefixed, as a hex dump shows it), gzip+base64, reversed, rot13 and `\uXXXX`
  escapes. Values under 4 characters are left alone, and a derived form shorter than 8 characters is not
  matched, so ordinary text doesn't get garbled.
- Dev servers (built): `lib/devserver.ts` asks main for a one-time grant of the folder's development values
  (`POST /secrets/dev-grant`, approved like a run, *Always allow* as a `dev` rule). It starts `electron/secret-env.cjs`
  with Electron as node and writes the control-server token, the grant and argv to its **stdin**, so neither sits in a
  process's environment. The wrapper claims the values (`/secrets/claim`, once, within a minute), runs the command
  with no shell, and redacts its output line by line. A command the policy refuses, a no or no vault starts the server
  the plain way, with a note in its log. Dev servers no longer inherit the control-server token either (`cliEnv()`).
- Stored results (built): main remembers the values each card used (a run, a fill, a dev server). `lib/runner.ts` sends
  that card's tool results through `POST /secrets/redact` before writing them to Weft's thread files (and so the search
  index); if main can't answer, the result is stored as "output hidden". Limits: the model saw the result as it was,
  the CLI's own transcript in `~/.claude/projects` keeps it, and the model's reply text isn't redacted.
- Not built: `mcp__secrets__request(name, environment, why)` (the card moves to *Needs you* with a paste field), values
  for HTTP requests (a header), a list of remembered approvals in the drawer, and patterns like `npm run job:*`.
- A PreToolUse hook (`lib/secret-guard.ts`, on every thread and the refactor scout) denies reading `.env*`
  (except templates like `.env.example`), `~/.weft/account.json`, the device key and the vault files. It's a
  hook, not `canUseTool`, because reads never ask, and `bypassPermissions` skips `canUseTool` entirely.
  - Files: `Read`, `Edit`, `Write`, `MultiEdit`, `NotebookRead`, `NotebookEdit`, `Glob`, `LS`, `Grep` (by path or
    glob, so `*.local` counts too), and the browser pane opening a `file://` URL to one. A write is turned away
    like a read: a thread that may not read a `.env` may not overwrite one either.
  - Bash: commands go through a shell parser (`lib/shell-parse.ts`) that follows quotes, escapes, heredocs,
    redirects, `$(…)`, `sh -c`, `eval`, `xargs` and `find -exec`. A command is turned away only when it is the
    one reading the file: `cat .gitignore | grep .env` runs, while `cp .env.local x` and `cat .e*` don't.
  - Code: `sed -e`/`grep -e` scripts and an interpreter's inline code (`python3 -c`, `node -e`, a heredoc) may
    mention `.env` freely; code is turned away only when it opens one (`open(…)`, `readFileSync(…)`, `Path(…)`,
    `subprocess.run(…)`, Ruby/Perl backticks, or a variable set to the path when the code opens something).
  - Dumps: `printenv`, bare `env`/`export`/`set`, `ps e`, `console.log(process.env)`, `print(os.environ)`,
    `echo $SOME_KEY`, and `vercel env pull` to stdout.
  - **The whole data folder is secret, not the files in it.** `~/.weft` holds the control server's
    bearer token, so anything that reaches into that folder reaches the master key: `find ~/.weft -exec cat
    {} \;`, `find ~/.weft | xargs cat` and `rsync -a ~/.weft/ /tmp/b/` are all turned away, even though they
    name no file at all (`lib/secret-guard-files.ts`: `reachesDataDir`).
  - **`~/.weft/show/` is the one folder inside it that is open.** It holds the pages a thread renders
    in the pane (plans, commits, how-tos, answers), and it is the one place the browser prompt tells a
    thread to write — so sealing it made the pane's own pages unreadable and unwritable
    (`lib/secret-guard-files.ts`: `DATA_OPEN`).
  - **`~/.weft/apps/` is open too (2026-10-29).** It holds the data mini apps (`apps/<slug>/index.html`
    and `weft-app.json`), and sealing the data dir had stopped threads building or editing one such as
    📈 Growth. App folders hold pages and manifests that name vault secrets by name only, never values.
    `~/.weft/scout/`, the refactor scout's cache (findings about code), is open as well (2026-10-31).
  - **An attachment opens to the card its user pasted it into (2026-10-31).** A thread couldn't Read the
    screenshot its user had just pasted. A board thread's guard knows its card (`secretGuardMatcher(cardId)`
    in `lib/guards/hooks.ts`), and `pastedInto` (`lib/secret-guard-pasted.ts`) lets a Read through when the
    file sits straight in an attachments folder and a user message on that card names it, or the user
    pasted it into an answer to that card's question (a `permission` item's `pasted`, from `lib/answer-pasted.ts`;
    questions.md, 2026-11-16). Only Read, one file
    at a time: the folder can't be listed (it holds every card's uploads), another card's attachment stays
    sealed, and a link in the folder is never followed. The scout and the skill reviewer have no card and get none.
    Every other folder and file in the data dir stays sealed: `vault/`, `threads/`, `attachments/`,
    `apps.json` (which pages are saved apps), `app-grants.json`, the tokens, and the control token. So does
    any path that climbs out of an open folder (`~/.weft/apps/../vault`, `~/.weft/show/../threads/x`: `..`
    is folded before the check, including on the `~/.weft/…` path the guard can't resolve) and any path
    whose real place is sealed: a symlink in `apps/` or `show/` is followed (dangling or not, and a path
    that doesn't exist yet through its nearest existing folder), so `apps/x -> ../vault` or a link to a
    project's `.env` is checked as the file it lands on (`realPlace` in `lib/secret-guard-files.ts`).
  - **Why a thread may edit a manifest: the grant covers every name it hands out.** A manifest decides
    which secrets a page's calls use, so an open `apps/` is safe only if any change there that would
    reach a new value asks the user again. Named reads always needed the env grant, and the grant's hash
    (`manifestHash` in `electron/app-data-grants.cjs`) voids it when the env, folder, `supabaseUrl` or a
    read changes. But `weft.env()` and a secret-filled `weft.fetch` used to run with no grant at all, the
    manifest's policy being their only gate: a thread could have added `"public": ["SUPABASE_SECRET_KEY"]`
    to Growth's manifest, opened the page in the pane and read the value off it with `read_page`, or
    added a `secrets` rule sending a key to a host of its choosing. Now the grant covers every name a
    manifest may hand out (`manifestNeeds`: the reads' names, the `secrets` keys and the `public` names),
    the hash covers `secrets` and `public` too (they join the hash only when present, so an app without
    them keeps its grant), and `weft.env()` and any `weft.fetch` that fills a placeholder run only under a
    live grant (`ensureGrant` in `electron/app-data-fetch.cjs`). With none, main asks Touch ID itself,
    naming every name, so a fetch-only page needs no grant bar; calls that arrive while it asks share the
    one prompt. A fetch that fills no secret still runs without asking: it can only reach the hosts the
    policy allows, with nothing from the vault. `requestSecret` stays ungated: it only answers whether the
    viewer's own value is set and adds a blank.
  - **Why editing a granted app's `index.html` alone needs nothing more.** The grant is over data, not the
    page's code: `index.html` isn't in the hash, and a page can only call the reads and the fetch policy
    its manifest declares, through main, which never hands it a value it isn't granted (a filled fetch's
    echo comes back masked). So an edited page gets no key it couldn't get before. What it can do is what
    any granted page can: show the granted rows, or send them where it likes. Those rows are the data the
    user agreed to show that page, and the thread could already see them by opening the page in the pane.
    The keys never leave main.
  - **A substituted path is still a path.** `cat $(echo .env)`, ``cat `echo .env` `` and `cat $'\x2eenv'`
    read the file, so the parser hands the guard the words a substitution stands for
    (`lib/shell-parse.ts`: `substituted`, `ansiC`).
  - **A runner's child is a command of its own.** `pnpm exec cat .env` and `npx cat .env` are parsed again
    as the command they run (`lib/secret-guard-bash.ts`: `execRunnerChild`).
  - **The CLI's own transcripts are secret.** `~/.claude` and `~/.claude.json` hold every secret value a
    thread ever saw, in plaintext, outside Weft's redaction path — so the secret guard turns them away
    (`inTranscriptDir`) and the folder guard no longer lists `~/.claude` as free to enter.
    **Save its memory folders (2026-11-02):** the system prompt tells a thread to keep memory in
    `~/.claude/projects/<project>/memory/`, and Write and an append to `MEMORY.md` were refused. `inMemoryDir` opens that
    folder alone, after folding `..` and following links (the folder must really be a `projects/<p>/memory`, and the
    file really in it), so `settings*.json`, hooks, skills and the `*.jsonl` transcripts beside it stay sealed: a thread
    that could write those could grant itself permissions. The folder gate takes the card's own memory folder as its own.
    **YOLO reads every transcript (2026-11-25):** a thread in YOLO (`bypassPermissions`, read from the PreToolUse hook
    input's own `permission_mode`, so a mid-thread switch counts on the next tool call) may read anything under
    `~/.claude/projects/` with Read, Grep, Glob, LS and read-only Bash (`cat`, `jq`, `grep`, `find`, `xargs` of a reader,
    `sed` without `-i`, a node or python one-liner that writes only to /tmp) — `lib/secret-guard-transcripts.ts`. Only
    reads open: in every mode a Bash line that names a transcript must be made of reads (`transcriptWrites`, so `rm`,
    `sed -i`, `find -delete`, `xargs rm`, a redirect or `cp` into the folder are refused), and only then are its paths
    swapped for `/tmp/transcripts/<name>` stand-ins for the rest of the guard. `~/.claude` settings and hooks,
    `~/.claude.json`, `.env` files, Weft's data dir and env dumps stay sealed in YOLO. A non-YOLO thread hears "switch
    this card to YOLO", not "run it in your own Terminal". The same rule holds on a Weft Worker, where YOLO is already
    Touch-ID signed.
  - **Text isn't a path (2026-11-02).** `gh pr create --body "…~/.weft/vault/…"` was refused because the guard read
    every word on the line. Words a command takes as text (`textWords`, `lib/shell-text.ts`) are skipped; a `$(…)`
    inside them still runs, and is checked as the command it is. `--body-file`, `-F` and anything a shell or an
    interpreter runs are still read as paths.
  - **A refusal says what the place is** (`lib/secret-guard-why.ts`, 2026-11-02). Everything used to read "Weft keeps
    secret values out of threads", so threads went looking for a secret in a memory file or a log. Now a `.env`, the
    vault and the tokens still say that; `~/.claude` says it's the CLI's folder and that memory is open; an attachment
    says it belongs to the card it was pasted into; the rest of the data dir and a worker's home say which of their
    folders are open. A paste that never arrived says so (`pastedElsewhere`).
- Paste guard in the Composer (`components/SecretPaste.tsx`): a paste that looks like a key (`lib/secret-detect.ts`)
  waits in a strip until you paste it anyway or drop it. A key that arrives any other way (typed, dictated,
  dropped in) shows the same strip as the message changes, with Remove it and Keep it.
- Commit scan: the pre-commit hook runs gitleaks, or without it `scripts/secret-scan.mjs`, which checks each
  added line against the same key shapes (test files and `gitleaks:allow` lines skipped).

Limit: an agent with unrestricted Bash can still print the env of a process it can reach, or write a script
that opens the file itself (`~/.weft/shell-token` included). This is a strong default, not a sandbox. Known gaps
(rechecked 2026-10-12, and again after the vault pentest of 2026-10-28):
- The env strip goes by names and known key shapes; a secret under a plain name (`MY_APP_CONFIG`) with an
  unusual shape still reaches threads. What it does now also strip by name alone are the loader hooks
  (`NODE_OPTIONS`, `LD_PRELOAD`, the `DYLD_*` family), because they run code in a thread's process whatever
  they hold; `NODE_EXTRA_CA_CERTS` stays, since it names a certificate rather than running one.
- Without gitleaks the commit scan knows only the key shapes in `lib/secret-detect.ts`. CI pins gitleaks but
  hasn't run yet.
- **The real answer is an OS-level sandbox**, not a longer classifier: a seatbelt belt of shell parsing
  can always be unbuckled by a shell feature the parser doesn't know (a new quoting form, an interpreter's
  inline code, a tool that walks a tree). Running each thread's process in a sandbox that cannot read
  `~/.weft` or `~/.claude` — macOS's `sandbox-exec`, or a container per thread — would make the file rules
  a second line of defence instead of the only one. The guard is what Weft can do today; the sandbox is
  what Weft should do next.

## On a Weft Worker

A worker card's `mcp__secrets__run` asks the owner's Mac instead of a main of its own: a `secret_run` device call with
names only, which Electron main re-reads with its own session, holds to the worker key it pinned on first use
(`electron/worker-pins.cjs`), approves with Touch ID in a window that shows the command first and names the worker
(Allow once, no Always), and answers with a `secret_use` command sealed to that worker for that card, ask nonce and exact
command. The worker runs it with `electron/secret-exec.cjs`, the same spawn and redaction as here, and keeps the values
in memory only. The design, guarantees and limits are in
[project-hosts.md](project-hosts.md#secrets-on-a-worker-h8-the-per-use-seal-as-built).

Since T2 the rest of the tools work there too, each a device call signed by the worker's pairing key that main re-reads
and answers from the vault the card's own repo names, through this Mac's clone of it (`electron/worker-vault.cjs`):
`list` (names), `add_blank` and `ask_add` (blanks made here; `ask_add`'s in-thread input on the desktop board fills this
Mac's checkout of the repo, `lib/use-ask-folder.ts`, so the value never passes through the worker), `set_value` (the value
sealed to this Mac's device key, stored after the usual Touch ID, which names the worker) and `push_to_vercel` (Touch ID,
from this Mac's linked clone). A worker card's dev server gets the development set after a Touch ID at every start and
restart, with no standing grant on a worker (`electron/worker-dev-env.cjs`), sealed to the worker and handed to
`electron/secret-env.cjs` on its stdin. `fill_field` and `request_access` stay the Mac's: the pane and the grants are
here ([why fill_field isn't planned on a worker](#fill_field-on-a-weft-worker-not-planned)). Lending the Mac's gog and gh sign-ins to a worker is not built: it needs a process boundary on the worker. The design, guarantees and limits are in
[project-hosts.md](project-hosts.md#the-vault-on-a-worker-t2-as-built).

A worker card's **Goose provider key** (built 2026-11-03, `supabase/migrations/20261103160000_goose_key_ask.sql`, not
applied) isn't a vault value: it's the key in this Mac's Keychain (`electron/goose-token.cjs`). Each Goose turn on a
paired worker whose provider takes one sends a signed `goose_key` ask (provider, endpoint, card, nonce) through the same
`worker_mac_ask` path as a dev server's env. Main (`electron/worker-goose-key.cjs`) refuses unless the provider and
endpoint are exactly what this Mac last set for that worker with Touch ID (`electron/worker-goose-set.cjs`, recorded when
`electron/widen-sign.cjs` signs the `settings.put`), asks Touch ID naming the worker, card, provider and endpoint, and
answers with a `secret_use` marked `use: "goose"`, sealed to the pinned box key for that card, ask, provider and endpoint
and signed by this Mac. The worker puts it in that one Goose process's env and redacts it from the turn
([weft-worker.md](weft-worker.md#goose-on-a-worker)). It is never kept on a worker.

### Kept on a worker

Built 2026-11-03 (H8's last step), with `supabase/migrations/20261103130000_worker_vault_keep.sql` (not applied). **Off, with
no UI since 2026-11-11**: Settings → Devices → Secrets went with the row's other buttons, and the safe default stays
(every secret use on a worker asks this Mac, and its value travels sealed for that one use). Nothing a worker holds got
wider: pairing's defaults ([weft-worker.md](weft-worker.md#defaults-at-pairing)) add passkeys and GitHub, never kept
values. Main's side below still runs for a set kept before (`watchVault` re-sends a changed value, Stop and Wipe narrow
it), and Forget and Revoke wipe it first (`lib/use-worker-keep.ts`, now only that bridge).

```
Mac   (until 2026-11-11) Settings → Devices → Secrets ─ tick the warning ─ Keep
main  electron/worker-keep.cjs keep: the worker row with its own session (yours, not revoked) ─ the box key it PINNED
      (refused if the row's key differs) ─ vault.valuesFor(this Mac's checkout, development|preview), no NODE_OPTIONS/DYLD_*
      ─ Touch ID ("keep N development secrets of o/r on the worker m1mini. Any code a thread runs there can read them")
      ─ each value seal(box key, keptPurpose(worker, repo, env, name, version)) ─ sign keepMessage with the device key
      ─ cloud_commands kind vault_keep ─ record name → {version, sha256} in ~/.weft/vault/worker-kept.json (safeStorage)
worker lib/worker-kept-vault.ts apply: the Mac key from the pairing code ─ signature ─ its own worker id ─ seq above the
      last one ─ a put no more than 10 min off ─ stores the sealed bytes as they came in kept-vault.json (600, its home)
use   a run or dev server ask carries kept: {NAME: version} (outside the signature: it can only narrow) ─ main asks
      Touch ID exactly as before ─ splitKept: a name whose claimed version and sha256 match its record is named, not
      carried ─ the sealed, Mac-signed secret_use says kept: {NAME: version} ─ the worker opens its own copy at exactly
      that version (lib/worker-secret-asks.ts); anything else travels sealed per use, as before
```

- **Each use still needs this Mac.** Keeping saves the value's trip, not the approval: every run and every dev-server
  start still asks Touch ID here, and the worker opens a kept value only for a `secret_use` this Mac sealed and signed
  after that Touch ID, naming that name and version. A passkey can't approve a use (vault asks stay on the phone or the
  Mac, [mobile-security.md](mobile-security.md)). A name the worker doesn't keep, keeps at another version, or that changed
  here since (its sha256 differs), travels per use: the fallback is today's per-use seal.
- **Taking back.** Stop (one project and environment), Wipe all, and a value set or removed here (`watchVault` wraps
  `vault.setValue` and `vault.remove`) are signed and sent without Touch ID, since they only narrow. A changed value is
  deleted from the worker at once and goes again on the next Keep, after Touch ID: no value reaches a worker without a
  Touch ID naming it. Revoking a worker in Settings → Devices sends Wipe first; the worker also deletes the file itself
  when its heartbeat gets "unknown worker key" (a revoke replaces its key hash), pairing to another Mac deletes it
  (`trustPairingMac`), and so does `weft-worker forget-macs`. A file another Mac wrote reads as empty.
- **Never production.** Development and preview only, refused on both sides; production values travel per use.
- **The threat, honestly.** Every card on a worker runs as the same OS user as the daemon, and `seal-key.json` sits beside
  `kept-vault.json` in its home. The path guards (`lib/secret-guard-files.ts`) stop a thread's tools, not code a thread
  runs (`node -e`, a script, a dependency's postinstall): that code can read both files and open every kept value,
  without any Touch ID ([project-hosts.md](project-hosts.md#connectors-on-a-worker-not-built-needs-a-process-boundary)
  lists the same ways in for tokens). So a kept value is as safe as the least trusted code any card on that worker runs,
  for as long as it's kept. Sealing at rest buys only this: a copy of `kept-vault.json` alone (a backup, a synced folder,
  a disk image without the home's key) opens nothing, and the Supabase row is blanked once taken. Revocation can't reach
  a box that never comes back online; a stolen box keeps what was kept on it. That is why it's off by default, behind a
  warning the user ticks, and never offered for production.

### fill_field on a Weft Worker: not planned

Weighed 2026-11-03 and left out. A worker card's browser is the worker's headless Chromium, and a worker card's
`fill_field` is refused with why (`FILL_ON_WORKER` in `lib/secret-tools.ts`, `FILL_REFUSAL` in
`lib/worker-browser-routes.ts`). The shape that was considered: the thread asks the Mac (a signed `worker_mac_ask` naming
the card, the page's https origin and the selector), main asks Touch ID naming the worker, site and secret, seals the
value to the worker's pinned box key for that one use, and the daemon types it over its CDP pipe and masks it in
`read_page`, as `secret_use` does for `run`. Every step of that can be built; what it promises can't be kept:

- **The thread would see it anyway.** `fill_field`'s promise is that the thread never has the value. On a worker the
  daemon, its Chromium and every card run as one OS user, so code a thread runs (a script, `node -e`, a dependency's
  postinstall) can read `seal-key.json` and the worker key, fetch the sealed row and open it, or read the value back out
  of the renderer's memory or the profile under the browser's `--user-data-dir`. The Mac's pane is in Electron main's
  process, which a thread's code can't attach to; the worker's has no such boundary.
- **`run` is different on purpose.** `mcp__secrets__run` hands the value to a command the user reads and approves, which
  could print it anyway, so the worker sharing a user with the thread adds nothing. A fill's approval names a site, not
  code, so a leak to the thread's code would be one the Touch ID prompt never mentioned.
- **What would make it safe** is the process boundary the dropped split would have given (cards as another OS user than
  the daemon and its Chromium, [project-hosts.md](project-hosts.md#connectors-on-a-worker-not-planned)). Until then a
  worker card fills a page by asking the user to, on their Mac, or uses `run` for a command that needs the value.

## Which card a vault request is for

A thread's grant, its unlocks and its audit line all hang off one card id, so that id has to be the
card's own — not whatever a request says. Electron main used to take the card id from the request body,
which meant a body that named another card's id acted as that card: another card's grant, another card's
Touch ID unlock, another card's line in the audit log. Now the server signs the card id and main checks
the signature before it believes it (2026-10-28).

- **The signature.** `lib/card-token.ts` signs the card id with the launch token (the same secret both
  sides already share, `electron/shell-token.cjs`), and the route is part of what is signed, so a signature
  for a fill can't be replayed on a run. `electron/card-token.cjs` verifies it in constant time.
- **The routes.** `/secrets/fill`, `/secrets/run`, `/secrets/dev-grant`, `/secrets/redact` and
  `/secrets/request-access` all take the card from the signature. A request that proves nothing has no
  card, so it acts for nobody: the pane's active card is no longer a fallback.
- **The grant is scoped to a site too.** A grant that names a page covers that page and no other, and the
  Touch ID prompt says which page; a grant with no site covers only the site-less powers (a command run, a
  dev server) and never a fill (`electron/vault-grants.cjs`).

## Audit log

Every time Weft opens something it keeps in the macOS Keychain, and every time a vault value is used, there's a line
for it. Built 2026-10-26.

- **Two layers, one log.** `electron/keychain-audit.cjs` wraps Electron's `safeStorage` once per thing it seals
  (`keychainFor("vault key")`, `"run rules"`, `"Vercel token"`, `"Supabase token"`, `"Cloudflare token"`,
  `"BlastCP sign-in"`, `"Slack tokens"`, `"Goose provider keys"`, `"Weft sign-in"`), so every open and seal is a line
  however it was reached. The vault adds what the Keychain can't see: which secret, for whom, where, and how it was
  allowed (`electron/vault.cjs`: reveal, copy, fill, send, read, set, add blank, import, copy to, remove,
  write `.env.local`, a denied Touch ID; `electron/secret-run.cjs`: run, dev server; `electron/vault-grants.cjs`:
  grant, revoke). A line names who (`you`, `thread` with card and title, `weft`) and, read back from your account,
  whose it is (the account's name, so a thread's line reads "Alex Miller's thread “…”"), the names, the site or command,
  `via` (`grant`, `touch-id`, `unlocked`, `rule`, `once`, `always`) and the outcome (`ok`, `denied`, `missing`,
  `error`). Never a value, not even a tail. The `via` words are decided in one place (`electron/vault-access.cjs`),
  so the fill, a command run with secrets and a grant all say the same thing.
- **Kept in the database, not on the Mac.** A file on your own disk is one you can edit, so the record is the
  `keychain_events` table in your Weft account and `~/.weft/vault/audit.jsonl` (0600; `lib/secret-guard-files.ts`
  keeps every thread out of `vault/`) is only the outbox: one JSON line per event not uploaded yet, with an id and a
  `seq`, this Mac's 1, 2, 3… (counter in `audit-seq.json`). Signed out, the outbox keeps the newest 4,000–5,000 lines;
  what's cut shows as a gap. Weft reading the same Keychain item
  again within 10 minutes (the sign-in is read on every Supabase call) is one more line with a `count` when the window
  ends, so its own repeats can't push your events out of the outbox. The window is keyed by item and action in one
  map every `keychainFor()` wrapper shares: most callers build a wrapper per read, and until 2026-12-10 each had its
  own empty window, so every sign-in read was its own row (365k rows, 209 MB, in a month, and the free plan's 500 MB
  went over).
- **Uploaded within seconds.** While you're signed in, `lib/keychain-audit-sync.ts` (started from `lib/copilot.ts`)
  reads the outbox every 5 s (`POST /secrets/audit-outbox`), upserts it into `keychain_events` and has main delete
  what went up (`POST /secrets/audit-synced`). Signed out, the lines wait and go up after the next sign-in. The line
  id is the row's primary key, so a retry never duplicates. The table
  (`supabase/migrations/20261025182200_keychain_events.sql`, `20261025194633_keychain_events_record.sql`): RLS read and
  insert your own rows, no update or delete; `created_at` is set by a trigger to the database's clock; `seq` is unique
  per account and Mac. So what's held back shows how late it came, and what's taken out of the outbox shows as a gap.
  A user can't edit the record, only add to it or stop Weft adding.
- **Folded every night.** pg_cron (`fold-keychain-opens`, 03:17 UTC) runs `private.compact_keychain_opens` over the
  past eight days: each run of the same Keychain open (one Mac, one item, by Weft, ok, no other line between, no
  number missing) becomes its first row with `seq_last`, the run's last number, and `repeat_count`, the opens in all
  (`supabase/migrations/20261210101318_keychain_events_fold_opens.sql`, `…101328_keychain_events_fold_cron.sql`).
  Folding, not deleting, keeps every number accounted for: `seqGaps()` counts a folded row as covering
  `seq..seqLast`, and a run never crosses a missing number, so a fold can't hide a real gap. What goes is each open's
  own time. The folded row reads "Weft opened the Weft sign-in 412 times in a row".
- **Where you see it.** Settings → Security → **Keychain access** (`components/KeychainAccess.tsx`,
  `lib/use-keychain-access.ts`, `lib/keychain-audit-view.ts`, the shapes in `lib/keychain-audit-types.ts`): the threads with standing access, each with Revoke,
  then the log as sentences ("Alex Miller's thread “Fix login” typed STRIPE_KEY (o/r) into dashboard.stripe.com ·
  standing access"), newest first. The lines come from your account (`GET /api/account/keychain-events`,
  `lib/keychain-audit-record.ts`) merged with the ones still waiting on the Mac (IPC `vault:activity`, board window
  only, `electron/vault-ipc.cjs`), which say "waiting on this Mac". A line that reached the account over 10 minutes
  late says so, and missing numbers show as "2 lines from this Mac never reached your account". The line under the
  log says where it's kept.

## Thread grants

One Touch ID lets one card use one project's vault for an hour without being asked again
(`electron/vault-grants.cjs`). Built 2026-10-26.

- **Covers** `mcp__secrets__fill_field` on any https site, `mcp__secrets__run` and the card's dev server secrets
  (`vault.useFor` and `secret-run.cjs`'s `approve` check `granted(card, vault id)` first). **Doesn't cover** writes
  (`set_value`) or pushes to Vercel unless the grant names them (below), nor a relay or anything that would show the
  thread a value: the one rule holds.
- **One approval for a whole setup** (2026-10-29). A thread setting up a service (the R2 move, say) used to ask for
  Touch ID five or six separate times: a run, a fill, a `set_value`, a `push_to_vercel`, a dev server. `request_access`
  now takes two more options, and the prompt tells threads to call it once, up front, before a multi-step setup:
  - `writes: true` also covers `set_value` (adding a name or filling a blank) and `push_to_vercel`. The Touch ID prompt
    says so in words ("and store secrets it makes in the vault and push them to Vercel"), so the yes is no wider than
    what it read. An **overwrite** (`replace: true`) still asks every time: it destroys the value that was there.
    `fillBlank` in `vault-routes.cjs` checks `vault.writeGranted(card, folder)`; `sendValue` in
    `vault-thread-tools.cjs` checks `grants.allowsWrite(card, id)`. Both take the card main proves from the signed
    body (`set_value` and `push_to_vercel` now send `cardProof`), never one the body names.
  - `span: "thread"` lasts until the card is Done, archived or deleted instead of an hour. The server watches the
    board bus for that (`lib/vault-grant-done.ts`) and calls `POST /secrets/revoke-card`; main caps it at 12 hours
    (`THREAD_MS`) anyway, so a server restart that drops the watch, or a card left in Review overnight, can't hold a
    grant open for good. Quitting Weft still ends it.
  - A later, narrower grant never shrinks a wider one: the hour after an approved command doesn't end a thread-long
    grant or drop its writes (`add()` keeps the wider `until`, span and writes).
- **Why not batch prompts, or hold them till the turn ends?** Each tool call waits on its answer: a thread can't go on
  to its next step until `set_value` says whether it stored the value, so there's nothing to hold until the end of a
  turn, and calls that really arrive together are rare (a thread runs its secret calls one after another). The data
  apps' shared prompt (`ensureGrant` in `app-data-fetch.cjs`) works because a page fires its calls in parallel. Asking
  once up front, naming everything, gets the same one Touch ID without a queue that would hide which call a prompt
  belonged to.
- **Why not a thread grant from the card menu or the approval window?** The menu is the user deciding on their own, and
  an hour is the safe default there; a thread that knows its work runs long asks for `span: "thread"` and says why,
  and the prompt quotes it.
- **Approving a run or a dev server is a way in too** (2026-10-29). A card used to ask on every command and every
  dev server restart (8 approvals in a day for one card). Now a yes there (Allow for 1 hour, or Always allow) also opens a
  site-less grant for that card and vault (`grantAfterApproval`, called from `approve()` in `secret-run.cjs`), so the card
  asks once. Site-less, it never covers a fill: typing a value into a page still asks for that page.
- **Two more ways in.** The card's right-click menu: **Give 🔐 Vault Access for 1 Hour** / **Revoke 🔐 Vault Access**
  (`lib/card-menu.ts`, `components/use-board-menus.ts`, IPC `vault:grant` / `vault:revoke`). Or the thread asks with
  `mcp__secrets__request_access` and a `why` (`POST /secrets/request-access`), which the Touch ID prompt quotes.
- **Always a fresh Touch ID**, never the drawer's unlock or a fill's per-site unlock. Kept in memory only: quitting Weft
  ends every grant. The drawer's idle lock doesn't (it would end them every three minutes). Every grant, revoke and use
  under a grant is an audit line with `via: "grant"`.

## Provider tokens from a vault ("Use VERCEL_TOKEN from aimhuge/weft")

A provider drawer with no token (Vercel, Supabase, Cloudflare; Slack's bot + app pair doesn't fit one value) offers one line
under its paste form when a project vault already holds the token: "Use VERCEL_TOKEN from aimhuge/weft 🔐".
`electron/provider-vault-token.cjs` lists NAMES only (`<provider>:vault-token-candidates`: `VERCEL_TOKEN`, `VERCEL_API_TOKEN`,
`VERCEL_ACCESS_TOKEN`; `SUPABASE_ACCESS_TOKEN`; `CLOUDFLARE_API_TOKEN`, `CF_API_TOKEN`; development before production, values
only, one per vault). Clicking calls `<provider>:use-vault-token`: `vault.sendValue` asks Touch ID (and audit-logs a `send`), reads
the value in main and hands it straight to the provider's own `setToken`, which checks it with the provider and seals it in the
Keychain. The value never reaches the renderer, a log or a thread; the board gets the provider's status, or `denied`/`missing`
with nothing changed. Board side: `components/VaultTokenOffer.tsx`, types in `lib/provider-vault-token.ts`.

## Already exposed today

- Fixed 2026-10-12: the Supabase session, refresh token included, is `~/.weft/account.sealed`, encrypted by
  safeStorage in Electron main (`electron/account-store.cjs`). The Next server reads and writes it through main's
  token-guarded control server (`POST /account/read` and `/account/write`, `lib/account-storage.ts`); an old plain
  `account.json` moves in on first read and is deleted. Outside the desktop app (`pnpm dev` in a browser) there's
  no main, so it's still the plain file there.
- Fixed in step 1: the secret guard turns away a thread's `cat .env.local`.
- Fixed 2026-10-28, by the vault pentest (`lib/pentest-repro.test.ts` keeps each finding as a
  regression, with a control beside it that was always denied):
  - A command substitution erased the path the guard read, so `cat $(echo .env)` and `cat $'\x2eenv'`
    read the file. The parser now hands the guard the words a substitution stands for.
  - `find ~/.weft -exec cat {} \;`, `find ~/.weft | xargs cat` and `rsync -a ~/.weft/ /tmp/b/` reached
    the control server's token without naming a file. The whole data folder is secret now.
  - `~/.claude` (the CLI's own transcripts, where every secret a thread saw is written in plaintext) was
    neither guarded nor even asked about. It is turned away now, and no longer free to enter.
  - A thread could `Write` a `.env` even though it could not read one, and `Glob`/`LS` weren't guarded.
  - `pnpm exec cat .env` and `npx cat .env` read the file past the guard. The runner's child is parsed now.
  - A card's one-hour grant was scoped to the card but not to a page, so it could type a secret into any
    https page it opened, including one it controls. The grant names its site, and the Touch ID prompt
    says which page.
  - The control server believed the card id in the request body, so a body that named another card acted
    as that card. The card id is signed now and checked in main (see "Which card a vault request is for").
  - Redaction missed hex, gzip+base64, reversed, rot13 and `\uXXXX` forms of a value.
  - `NODE_OPTIONS`, `LD_PRELOAD` and the `DYLD_*` family reached a thread's process, where they load code
    before it runs its own. They go by name now.

## How step 2 is built

- `electron/env-writeback.cjs`: the import preview offers "Then let Weft write .env.local from the vault" when the
  project has a `.env.local` Weft doesn't write yet. `vault.writeBack(folder)` refuses a file git tracks, or one
  holding a value the vault doesn't (import it first); otherwise it adds `.env*.local` to `.gitignore` if git doesn't
  ignore it, and writes the development values under a `# Managed by Weft` header (mode 0600, renamed into place;
  names still missing are comments). From then on every change to that vault (add, import, copy, remove) rewrites
  every managed `.env.local` of its folders. A watcher on the folder (not the file, which each write replaces) sends
  `vault:changed` to the board when the file changes into something Weft didn't write, and the nudge reads "You
  edited .env.local: import the change into the vault?". A line you delete by hand comes back at the next rewrite.

- `electron/vault-crypto.cjs`: libsodium. `newKeypair` (X25519), `newVaultKey`, `wrapKey`/`unwrapKey` (sealed
  boxes), `encrypt`/`decrypt` (XChaCha20-Poly1305 with `aad(vaultId, name, environment, keyVersion)`).
- `electron/device-key.cjs`: `~/.weft/device-key.json` holds the public key and the private key encrypted by
  `safeStorage`; with no safeStorage, Weft refuses instead of writing the key in the clear.
- `electron/vault-store.cjs`: one `~/.weft/vault/<hash of id>.json` per vault (mode 0600): the key version, a
  grant per device (the vault key sealed to it), and entries with ciphertext, nonce and key version. A name from
  `.env.example` is an entry without ciphertext ("missing"). `list` returns names and 4-character tails only.
- `electron/dotenv.cjs`: the parser and the file rules (which file feeds which environment, names-only
  templates, Vercel pulls). `electron/vault-id.cjs`: the vault id from `git remote` (`github:owner/name`, or
  `folder:<path>`; `parseRemote`, `vaultIdFor`). `electron/vault.cjs`: the overview with the nudge, the import preview, `importPicks` (which reads the files again
  in main, so values never pass through the board), `setValue` (a typed secret; checks the name) and `copyTo`
  (vault to vault, in main), reveal and copy behind `createUnlock` (Touch ID, open for 3
  minutes from the last use), and `registerVault`, whose IPC handlers refuse any sender but the board's
  webContents.
- The board: `window.weft.vault` (`electron/preload.cjs`), `lib/vault-view.ts` (what the drawer shows),
  `lib/use-vault.ts` (loads on folder change and window focus; `useIdle` locks after 3 idle minutes), and
  `components/VaultDrawer.tsx` (its row, form, filter and import preview in `components/VaultParts.tsx`)
  inside the library drawer's shell in `components/LibraryRail.tsx`.

## Build order

1. **Guardrails** (no backend needed): the secret-guard hook, the env strip in `cliEnv()`, gitleaks
   in Weft's own pre-commit hook and CI, the Composer paste guard. Built; audited 2026-10-11.
2. **Device key and local vault** (built 2026-10-11): keypair in the Keychain, the vault in main, a Secrets panel per
   project, `.env` import with preview and nudge. Finished 2026-10-12: `.env.local` written back with a watcher for
   edits (`electron/env-writeback.cjs`), and the refresh token moved behind `safeStorage`.
3. **Agent tools, dev-server injection, redaction.** Built 2026-10-12: `list`, `fill_field`, `run`, dev-server injection,
   redaction of stored tool results. Still open: `request`, values for HTTP requests, the approvals list in the drawer.
4. **Supabase sync** (built 2026-10-27): the tables above with ciphertext only, multi-device grants, recovery
   key. The schema is `supabase/migrations/20261027163113_team_vault.sql` (applied to live Supabase), and the
   desktop half is `electron/vault-sync.cjs` (pull, push, the offline queue, Realtime),
   `electron/vault-grant.cjs` (the TOFU wrap), `electron/vault-rotate.cjs` (rotate on removal) and
   `electron/vault-recovery.cjs` (the 24 words). See [teams-vault.md](./teams-vault.md).
5. **Vercel push** (built 2026-10-12): names diff per environment, push per name with Touch ID, from the drawer or a
   thread. Pull built 2026-10-13: plain Vercel variables the vault has no value for come down, by hand or live through a
   team webhook (docs/architecture/vercel.md); the drawer's Pull previews them by environment, names the sensitive ones
   it can't read back, and asks one Touch ID (2026-11-05). Still open: "changed" (needs Vercel's values).
6. **Teams** (built 2026-10-27): invites, fingerprint check, roles, rotate-on-remove, the event log in the panel.
   A team-linked repo's vault is the team's (built 2026-11-07): linking shares it, any member may add keys, and a Mac
   is approved once for the team ([teams-vault.md](./teams-vault.md#a-linked-repo-shares-its-vault)).
