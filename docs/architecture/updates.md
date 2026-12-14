# Releases and updates

Weft ships as a Mac app with everything inside it: the Electron shell, the Next.js server (`Resources/server`) and
the board's UI. Nothing is hosted, so every change, UI or server, reaches people through an app update. The server
reads `~/.weft`, starts Claude Code and terminal shells, and answers only on 127.0.0.1, which a hosted page can't do.

## What's inside the app

| Where | What | How it gets there |
| --- | --- | --- |
| `Resources/app.asar` | `electron/` and the main process's only packages: `libsodium-wrappers` (the 🔐 vault) and `node-pty` (the terminal; its darwin prebuild unpacked beside the asar so the native module loads) | `build.files` in `package.json`; every other `node_modules` folder stays out |
| `Resources/server` | The Next.js standalone server, run by Weft Helper as Node (`electron/server.cjs`), with only the packages it imports, mostly the Agent SDK's Claude Code binary (~240 MB) | `next build` with `WEFT_STANDALONE=1`, then `scripts/prepare-standalone.mjs` |
| `Resources/toolchain` | The toolchain, below | `scripts/bundle-toolchain.mjs` |
| `Resources/plugin` | Weft's own skills | `extraResources` |

### Toolchain

A fresh Mac has no Node, pnpm, Claude Code or puku, and Weft users should still be able to build Next.js + Supabase
projects. `toolchain/bin` holds `node`, `npm`, `npx`, `pnpm`, `pnpx`, `puku-cli`, `claude` and `gog`: shell wrappers that run
on Weft Helper with `ELECTRON_RUN_AS_NODE=1` (Electron 44 is Node 24, the same major as Vercel's default), except
`claude`, which runs the Agent SDK's binary from `Resources/server`, and `gog`, the Google Workspace CLI: one Go binary
downloaded from its GitHub release and checked against a pinned sha256 (docs/architecture/connectors.md). `electron/main.cjs` appends the folder to the
**end** of PATH after `fixPath()` (`appendToolchain()` in `electron/env.cjs`), so threads, the terminal drawer, dev
servers and `which claude` / `which puku-cli` (login, puku threads) find them, and a Mac's own tools always win.

`scripts/bundle-toolchain.mjs` pins npm, pnpm and `@puku/puku-cli` (from the registry) and prunes puku: ripgrep and
sharp for other platforms, `better-sqlite3` (puku uses `node:sqlite`; the prebuilt binding has Node's ABI, not
Electron's), and its telemetry: OpenTelemetry goes, `@sentry/node` becomes a no-op stub. 426 → 196 MB, ~230 MB for
the whole toolchain. Not shipped: git (macOS offers the Command Line Tools on first use), gh, Docker, Homebrew;
`npx supabase` and `npx vercel` fetch those CLIs per project.

Verified on Electron's Node with nothing else on PATH: `create-next-app` (npm and pnpm), `next build` with Turbopack,
`@supabase/supabase-js`, `supabase` and `vercel` through npx / pnpm dlx, and a puku thread through the Agent SDK with a
tool call.

## Cutting a release

1. Bump `version` in `package.json` and commit it from a Weft thread. Weft commits the release notes right after on its
   own (docs/architecture/changelog.md): Unreleased in `CHANGELOG.md`, the committed entries plus any lines typed there,
   becomes `## [X.Y.Z] - date`.
2. Tag `vX.Y.Z` on that notes commit (HEAD), and push the tag. Tagging in the same Bash line as the bump commit tags the
   commit before the notes, and the release fails on the missing section.

A bump Weft didn't see (a Codex thread, a commit made outside Weft) gets its section by hand: `pnpm changelog:release X.Y.Z`.

Before the tag, the Copywriter writes the version's "What's new" splash (below) with `node scripts/release-splash.mjs X.Y.Z`.
The whole run, as it works today (commit, bump, splash, tag, build on a mini, publish, check weft.zip), is the repo-only
`/release` skill in `.claude/skills/release/SKILL.md`.

`.github/workflows/release.yml` runs on the tag, on an Apple silicon runner:

- refuses a tag that doesn't match `package.json`, runs the tests;
- `scripts/release-feed.mjs` writes `dist/update.json` and `dist/release-notes.md` from that version's CHANGELOG section
  (and fails when the section is missing). It runs after the build, with `--zip dist/Weft-X.Y.Z-arm64.zip`, so the feed
  carries that zip's `sha256` and `size` and Squirrel checks what it installs;
- `pnpm dist:release` builds the dmg and zip (`Weft-X.Y.Z-arm64.*`), signed with the Developer ID certificate,
  hardened runtime with `build/entitlements.mac.plist`, and notarized;
- `pnpm dist:linux` (on a Linux box) builds `Weft-X.Y.Z-<arch>.AppImage` and `.deb`: unsigned, no auto-update feed yet. `bundle-toolchain.mjs` writes wrappers that find `resources/` and the `weft` binary instead of `Contents/`; `node-pty` has no Linux prebuild, so it is taken from `build/Release` after `pnpm install` compiles it;
- checks the signature with `codesign` and Gatekeeper with `spctl`;
- publishes a GitHub release with the dmg, the zip and `update.json`;
- then its `windows` job (`.github/workflows/windows.yml`, also started by any published release) builds the unsigned
  `Weft-Setup-X.Y.Z-x64.exe` (`windows-latest`) and `-arm64.exe` (`windows-11-arm`) and adds each, its `.blockmap` and
  its feed (`latest.yml`, `latest-arm64.yml`) to the release. Windows updates through electron-updater from its arch's
  feed, not Squirrel (docs/architecture/windows.md).

Local `pnpm dist` stays an unsigned `--dir` build (`CSC_IDENTITY_AUTO_DISCOVERY=false`, so no certificate in your
keychain gets picked up by accident). A local signed dmg is `NODE_ENV=production pnpm dist:release`: it signs with
the Developer ID in your keychain and skips notarization without the `APPLE_API_*` variables, so Gatekeeper on
another Mac asks before the first open.

### Building on the minis (`pnpm dist:remote`)

`scripts/package-remote.sh` runs the heavy part off this Mac: it picks m1mini, else m2mini (SSH reachable, 12 GB free;
`--host` forces one), rsyncs the working tree to `~/dev/weft-build`, runs `pnpm install`, the standalone `next build`,
`prepare-standalone` and `bundle-toolchain` there, and rsyncs `.next-dist` and `.toolchain-dist` back. electron-builder
then packs and signs here with the Flexbike Developer ID (`WEFT_SIGN_IDENTITY`, default `Flexbike, Inc. (H78XB55WG8)`),
because the private key lives only in this Mac's keychain. It notarizes when the `APPLE_API_*` variables are set.
`--check` only tests the builder and the identity; `--no-sign` packs unsigned.
electron-builder's output goes through `scripts/build-log-filter.mjs`, which hides the known-harmless lines listed in
`scripts/build-log-ignore.json` (pnpm's abbreviated duplicate references, other platforms' sharp and esbuild binaries)
and says how many it hid. A "not found on disk" line naming any Mac package still shows.

### Secrets

| Secret | What |
| --- | --- |
| `MAC_CERT_P12_BASE64` | The "Developer ID Application" certificate and its key, exported as .p12, base64'd |
| `MAC_CERT_PASSWORD` | The .p12's export password |
| `APPLE_API_KEY_P8` | An App Store Connect API key (.p8 file contents), for notarization |
| `APPLE_API_KEY_ID` | That key's ID |
| `APPLE_API_ISSUER` | The issuer ID shown above the keys list |
| `WEFT_GOOGLE_CLIENT_ID` | Weft's own Google OAuth client id, baked into the build so Settings → Connectors can sign a Google account in with no setup |
| `WEFT_GOOGLE_CLIENT_SECRET` | That client's secret |

The certificate belongs to the Apple Developer team that publishes Weft; Gatekeeper shows its name. Weft publishes
from Alex Miller's individual membership, not Flexbike Inc's.

## Downloads

weft.zip's download button and `weft.zip/download` (`app/download/route.ts`, a 302 to the newest dmg; the link to
share) both read the release feed through `latestRelease()` in `lib/home-release.ts`, cached for minutes (Next's "minutes" profile: re-read at most once a minute), so a new release
reaches the site without a deploy. When the `/releases/latest/download/` path fails or times out (it answered 504 for minutes on 2026-11-09 while the API was fine), `latestRelease()` and `latestWindowsInstaller()` fall back to `api.github.com/repos/aimhuge/weft/releases/latest` and read the tag and the dmg / `-<arch>.exe` assets from it. The installed apps' updaters have no such fallback: Weft downloads the zip from the same failing path, so they retry on their next check.

## How an installed Weft updates (`electron/updater.cjs`)

The update's own logic is in `electron/updater.cjs`; `electron/updater-app.cjs` is the wiring around it (Squirrel,
the dialogs, the notification, the board's running count), so the logic file stays readable on its own.

- A packaged Weft fetches `https://github.com/aimhuge/weft/releases/latest/download/update.json` 30s after launch and
  every 4 hours (`WEFT_UPDATE_FEED` overrides it). Dev mode follows origin/main instead (below, #dev-mode).
- `update.json` is Squirrel.Mac's static JSON feed (`currentRelease`, `releases[].updateTo.url` → the zip), plus
  `page` and `download` for the fallback. The zip's `sha256` and `size` go in `updateTo` too, and Weft checks the
  downloaded zip against both before Squirrel sees it (`checkDigest()` in `electron/updater.cjs`; the hash is taken as
  the bytes stream in): `scripts/release-feed.mjs` hashes the built zip, and the release workflow writes the feed
  after the build so the hash is of the file that was published.
- When the feed's version is newer, **Weft downloads the zip itself** and hands it to Squirrel over a localhost proxy
  (`electron/update-download.cjs`):
  - Electron's built-in `autoUpdater` (Squirrel.Mac) emits no download-progress events, so a bar drawn from it would sit
    at zero and jump to full. Weft streams the zip with `fetch` instead, so every chunk updates the byte count, and
    reports at most every 256 KB so the window isn't redrawn hundreds of times a second.
  - The finished file is served to Squirrel by a `127.0.0.1` HTTP server that speaks Squirrel's feed format: it answers
    `/` with `{ currentRelease, releases[] }` whose `updateTo.url` points at its own zip path, and answers that path
    with the bytes. Squirrel fetches the feed and the zip from there, so the bytes cross the network exactly once, and
    Squirrel still does the signed install and the atomic bundle swap. The server needs a password in the
    `Authorization` header (a random one per download, given to Squirrel with `setFeedURL`), and answers only its own
    two paths.
  - `setFeedURL` must say `serverType: "json"`: that static format is what the proxy serves, and without it Squirrel
    expects a bare `{ url }` and fails. 0.9.8 to 0.9.10 shipped without it, so no Mac on those versions could install
    an update on its own; each needs one manual install of 0.10.0 or later. `updater.test.ts` pins the call.
  - This is the shape `electron-updater`'s `MacUpdater` uses. Weft doesn't use electron-updater on macOS because that
    would need a different feed (`latest-mac.yml`) and a different release pipeline. Windows uses electron-updater
    already, and it reports progress itself, so it isn't routed through here.
  - No npm dependency: the app bundle ships no `node_modules`.
- Once downloaded: a notification, and the Weft menu's item becomes **Restart to Update to X**. The update also
  installs on the next quit. With threads running, restarting asks first: **Restart When Idle** (the default) arms the
  server's drain (`lib/restart-when-idle.ts`) with `then: "update"`, and once the last turn ends the server calls the
  control server's `POST /app/restart`, which runs `updater.installNow()`; **Restart Now** installs at once.
- Left alone, a ready update installs itself: every minute (`QUIET_CHECK_MS`) `installWhenQuiet()` restarts into it
  when the Mac has had no keyboard or mouse input for 10 minutes (`AWAY_SECONDS`, Electron's
  `powerMonitor.getSystemIdleTime()`) and the board reports exactly 0 running threads. A count the server couldn't give
  (an error, a 403) counts as busy, so it never cuts a turn off. The ready notification's click opens the Software
  Update window; its **Restart Now** button goes through the same `install()` as the menu, asking when threads run.
- Squirrel only installs into a signed app. An unsigned build (or any download, checksum or Squirrel error) falls back
  to **Download Weft X…**, which opens the release page. The reason stays on the state as `error`, and the Software
  Update window says it ("Weft couldn't install it on its own (…)"); it also goes to `~/Library/Logs/Weft/updater.log`
  (`fileLog()` in `electron/updater-app.cjs`), since a packaged app's console goes nowhere.
- **What an update brings, and what it installs.** Squirrel replaces the whole `.app` bundle, so the new
  bundle arrives with its code: `app.asar` (Electron main's packages, in the derived allow-list) and
  `Resources/server` (the Next standalone bundle) are already installed by the update itself. The one
  tree on disk that is installed *separately* from the bundle is `Resources/toolchain/puku` — puku-cli's
  tree, which `scripts/bundle-toolchain.mjs` installs at build time from a caret range with no lockfile
  and then prunes packages out of. So the app runs **`pnpm install`** against that tree after an update
  (`electron/toolchain-install.cjs`), in the background: the board never waits for it. It knows an update
  landed by the version changing since the last launch (`electron/updated-since.cjs`), so an ordinary
  relaunch installs nothing and only checks the tree.
  It is not run against the app's own packages: those live inside the asar, already installed, and a
  `pnpm install` beside an asar would write a `node_modules` folder nothing reads.
- **The app checks its own bundle at boot** (`electron/runtime-deps.cjs`): the packages Electron main
  requires are resolved from inside the asar, and one that is present but won't load is caught by
  requiring it. A bundle missing a package shows the splash's error state naming it, instead of the
  native "A JavaScript error occurred in the main process" dialog of 2026-10-28.
- The Weft menu always has the item, and the File menu repeats it under New Thread (the only place off a Mac), and in the app it opens the **Software Update** window (`electron/update-window.cjs`,
  `update.html`, `update.js`, `update-preload.cjs`; the About window's pattern): this Mac's version, the newest, the last
  check, the release notes and one button for the next step (Check Now, Download…, Restart to Update). Opening it while
  idle checks right away. `electron/update-view.cjs` words each state (a feed 404 reads as "no release published yet");
  the updater keeps `notes`, `checkedAt`, `error` and `upToDate` in its state for it, and `updater.info()` hands it over.
  The notes are the CHANGELOG section in markdown; `electron/release-notes.cjs` turns them into headings, bullets and
  paragraphs with bold and code spans (dropping the developer file lists), and `update.js` builds them with
  `textContent`, never as HTML.
  Without a window (`openWindow` unset) **Check for Updates…** falls back to message boxes.
- **The download's progress is shown in that window.** While the zip downloads, a bar sits under the version rows with
  the percentage and the sizes ("512 KB of 1.0 MB downloaded"), because Weft downloads the zip itself and knows how far
  it has got. When the server sends no content-length, the bar runs without a number on it. The bar is gone in every
  other state.

## Dev mode (`electron/dev-update.cjs`)

Weft run from its own checkout (`pnpm desktop`, `~/Applications/Weft.app`) updates from origin/main, not Releases.
`withDevUpdates` wraps the release updater in `electron/menus.cjs` when `!app.isPackaged`, so the menu item, the
Software Update window and `update-view.cjs` (its `dev` branch) work unchanged.

- **Check** (30s after launch, every 4 hours, and Check Now): `git fetch origin main`, then the commits HEAD lacks;
  "What's new" lists their subjects. A checkout off `main`, or with commits origin/main doesn't have, says so and stops.
- **Update Now**: `git merge --ff-only` to the fetched commit. Never a merge, rebase or stash: other cards' uncommitted
  work shares this tree, and git refuses a fast-forward that would overwrite it.
- **Dirty files the update also changes** (`electron/dev-update-merge.cjs`): git refuses the fast-forward even when
  the card's edits and the new commits touch different paragraphs. Weft reads the refused files from git's error and
  test-merges each with `git merge-file -p` (ours = the working copy, base = HEAD's version, theirs = the target's).
  - Every file clean: the working copies are copied to `~/.weft/update-backups/<time>/`, put back to HEAD
    (`git checkout HEAD -- <files>`), the fast-forward runs, and the merged text is written over the new version, so
    the cards' edits stay uncommitted on top of the update. A staged edit in one of those files comes back unstaged.
    If the fast-forward still fails, the working copies are written back and git's reason is shown.
  - Any file conflicts: nothing is touched, and the window names the files and the open cards that edited them
    (their `touchedFiles`, from `/api/cards`; just the file names when the server can't answer), then "Commit those
    cards, then check again."
  `pnpm install --frozen-lockfile` follows when `package.json` or the lockfile moved.
- **Restart**: `next dev` reloads the board and server on its own, so a restart is only offered when `electron/` or
  `package.json` changed since Electron launched, or the checkout's version differs from the running one (a `git pull`
  in a terminal counts too). **Restart to Update** arms Restart When Idle (`relaunch`).

## What's new after an update (`lib/release-splash.ts`)

The first time Weft opens on a version that has a splash, the board shows **What's new in Weft X** once: up to three
short lines, sometimes a video, **Full release notes** (the GitHub release) and **Nice** (`components/ReleaseSplash.tsx`,
mounted in `components/HeaderBadges.tsx`).

- The lines live in `lib/release-splashes.json` (`{ "X.Y.Z": { "lines": [...], "video"?: "/whats-new/X.Y.Z.mp4" } }`), which
  ships inside the app, so an update brings its own splash. A version with no entry shows nothing.
- `scripts/release-splash.mjs X.Y.Z [--video …] [--dry-run]` writes the entry in the Copywriter's voice: its soul from
  `lib/agents-built-in.json`, the version's CHANGELOG section as the brief, puku-cli (puku-ai-2.8) as the writer, or
  `claude -p` with `WEFT_SPLASH_CLI=claude`.
- `decideSplash()` reads the version last seen from localStorage (`weft-splash-version`). The same version: nothing. No
  welcome answered yet (a fresh install): record the version, show nothing, so new users meet the welcome, not release
  notes. Older or none stored with the welcome answered (someone who had Weft before the splash existed): show it.
  Newer stored (a downgrade): record quietly. The version is recorded as the splash opens, and decided once a launch
  (`lib/use-release-splash.ts`); an unreadable welcome leaves it for next launch.
- The video plays muted and looping, with controls for the sound (the feature intros' rule: nothing talks unasked).
- Settings → General → Reset tips clears the version seen (`resetOnboarding` in `lib/welcome-client.ts`), so the current
  splash shows again on the next launch: that's how to preview one in dev mode, where the version is `package.json`'s.

## Server patches

Most changes (the board's UI, `lib/`, `app/api/`, Weft's skills) live only in the Next.js server's own code, a small part
of the app next to Electron, the toolchain and the Claude Code binary. A **server patch** ships just that part, between
versions: no version bump, notarization or dmg, and it goes live without relaunching the app.

| Piece | What |
| --- | --- |
| `scripts/server-patch-deps.mjs` | The fingerprint of the standalone server's `node_modules` (every file's path and size, hashed). `prepare-standalone.mjs` writes it into every full build as `Resources/server/weft-deps.json` |
| `scripts/server-patch-release.mjs` (`pnpm patch:release`) | Refuses a dirty tree, a version with no `v<version>` tag, and any change since that tag to `electron/`, `pnpm-lock.yaml` or `build/` (they only ship in a full release). Builds the standalone server, tars `server.js`, `package.json`, `public/`, `.next-dist/` and `plugin/` (no packages) into `dist/patch/weft-server-<version>+<sha>.tar.gz`, and writes `patch.json`. `--publish` uploads both to the rolling `patch-latest` prerelease (so GitHub's "latest" stays the app version) and deletes older tarballs |
| `electron/server-patch-feed.cjs` | `patch.json` is `{ payload, signature }`: the details (`version`, `build`, `seq`, `deps`, `url`, `sha256`, `size`, `notes`, `commit`) as a JSON string, signed with ed25519. `whyNot()` says why a Mac shouldn't take one |
| `electron/patch-key.cjs` + `scripts/server-patch-keygen.mjs` | The public key the app trusts. The keygen runs once, in your own terminal: it writes the public key here and prints the private key one time for 🔐 Add as `WEFT_PATCH_SIGNING_KEY` (weft vault, production). `null` = no key, the build takes no patches |
| `electron/patcher.cjs` + `electron/patcher-app.cjs` | Checks `patch-latest/patch.json` 45 s after launch and hourly (`WEFT_PATCH_FEED` overrides). Takes a patch only when its signature checks out, it's for this app version and these packages, it's newer than the one staged or running, and it never failed here. Downloads, checks size and sha256, stages it, notifies (**Switch Now**). Waits while a full update is downloading or ready |
| `electron/server-patch.cjs` | Stages into `<userData>/patches/<build>/` with `node_modules` a link to the app's own, and `current.json` naming it. `serverPaths()` is where `server.cjs` starts the server from on every launch, so a restart picks up the staged patch. Patches from another app version are cleared at start |

Going live: once no thread runs and nobody has touched the Mac for 10 minutes, the patcher restarts the server (not the
app) and reloads every page it serves. **Switch Now** asks first when threads run (**Switch When Idle** arms the
restart-when-idle drain, which relaunches the app). A relaunch also picks the patch up.

Rolling back: a patched server that dies within its first minute, or runs out of the crash budget, goes on
`patches/bad.json` and `server.cjs` relaunches the app's own server straight away (`patchFailed()`). The Software
Update and About windows show the running version as `0.6.7+abc1234`.

Shipping one: `mcp__secrets__run("pnpm patch:release --publish", ["WEFT_PATCH_SIGNING_KEY"], environment: "production")`
on a committed tree whose `electron/` matches the tag. A patch can't carry a change to Electron main, a new or
moved package, or the toolchain; those still need `/release`. The first app version with the patcher, and a key, has to
ship as a full release before any Mac can take a patch.

## Gaps

- v0.4.0 (2026-10-17) was published by hand: built from a clean `git archive` of the tag, signed with the Developer ID
  in the Keychain, not notarized (no Apple API key yet; `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`, `APPLE_API_KEY_P8` are
  blanks in the vault), and `gh release create` with the dmg, zip and update.json. The tag's workflow run was cancelled:
  the repo has no signing secrets. Squirrel's install of a signed update is still unproven until 0.4.1.
- arm64 only. Intel Macs would need an `x64` (or `universal`) target and their own zip in the feed.
- No delta updates: each full update downloads the full zip (server patches cover the server between versions).
- `countRunning` in `updater.cjs` repeats the one in `keep-working.cjs`.
- The toolchain's versions are pinned in `scripts/bundle-toolchain.mjs` and move only when someone bumps them.
- A puku trial for people without a Puku account (Weft's key behind the deployed Weft) is its own card; until it
  lands, a puku thread needs `puku-cli auth login`.

## Channels (brew and apt): machinery only

Nothing publishes to Homebrew or apt yet and no workflow calls these; `scripts/release-channels.mjs` builds what a
channel needs from a release's artifacts, so turning one on is a CI step plus a repo.

- `node scripts/release-channels.mjs cask <version> [dmg]` writes `dist/weft.rb`, a Homebrew cask (url from the GitHub
  release, sha256 of the dmg). It belongs in a tap repo, `aimhuge/homebrew-weft` at `Casks/weft.rb`
  (`brew install --cask aimhuge/weft/weft`); the release URL must be public. The official homebrew-cask needs a notarized app and notability.
- `node scripts/release-channels.mjs apt <debDir>` makes a flat apt repo (`apt-ftparchive`, Linux) from the `.deb` files
  `pnpm dist:linux` writes; `Release` is signed with `$WEFT_APT_GPG_KEY` when set. Host `dist/apt` on any static site (R2, Pages).
