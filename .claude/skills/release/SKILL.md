---
name: release
description: Ship a new Weft version end to end — commit the tree, send the server's changes to installed Macs as a server patch first, bump the version, have the Copywriter write the "What's new" splash, tag, build and sign the dmg on a Mac mini, publish the GitHub release the installed apps update from (the OTA), and check weft.zip offers it. Use when the user says "release", "ship a new version", "build a new dmg", "push an OTA", "ship a server patch" or "cut X.Y.Z". Weft's own repo only.
argument-hint: "[version, default: next patch]"
---

Ship Weft `$ARGUMENTS` (or the next patch after `package.json`'s version). Releasing is described in
docs/architecture/updates.md; this is the order that works today, with the traps each step has hit.

Open a plan page in the pane first (one card per step below) and tick them off as you go.

## 1. Commit the working tree

- `git status --short | wc -l`. "Commit everything" means every thread's work: stage by path, never `git add -A`:
  `git ls-files -m -o -d --exclude-standard -z | xargs -0 git add --`, then one `git commit -F -` with a body naming the features.
- The pre-commit hook type-checks and lints the staged files on their own. When it refuses, fix the errors (usually
  in-flight test files and `.cjs` JSDoc types), run `pnpm typecheck` once, test the files you touched, and commit again.
  Never `--no-verify`.
- Secret scanners: a test fixture shaped like a real token (`xoxb-…`, `ghp_…`, `AKIA…`) makes GitHub refuse the push.
  Build it at runtime instead (`"xoxb" + tail`). If an unpushed commit already has one, rebuild the unpushed commits
  with the fixed blob on a temporary index (`GIT_INDEX_FILE`, `read-tree`, `update-index --cacheinfo`, `write-tree`,
  `commit-tree`, then `update-ref refs/heads/main <new> <old>`) — no amend, no reset, no stash: other threads share the tree.

## 2. Server patch first (the fast OTA)

Before anything is bumped or built, get the server's changes to the Macs already running Weft: a server patch is a
~80 MB signed tarball that installed apps take within the hour and switch to with a server restart, with no 500 MB
download, no relaunch and no manual install (docs/architecture/updates.md#server-patches). The full build follows for
new installs and for whatever only it can carry.

- `PREV` is `package.json`'s version (the one installed Macs run; the bump comes after this step). Push main first.
- What changed: `git diff --name-only vPREV HEAD`. The patch carries everything but `electron/`, `pnpm-lock.yaml` and
  `build/` (`APP_ONLY` in `scripts/server-patch-release.mjs`).
  - **Only app-side files changed** (Electron main, packages, build config): no patch; go to step 3.
  - **Only server-side files changed**: `mcp__secrets__run("pnpm patch:release --publish", ["WEFT_PATCH_SIGNING_KEY"], environment: "production")`
    on the committed tree. Ask whether the full build is needed at all: a patch-only release is fine when nobody needs
    a new dmg; the user's "build and push to web" means yes.
  - **Both**: the script refuses (server code may lean on the new Electron side). When the server changes stand alone,
    build the patch from a detached worktree of HEAD with `electron/` and `build/` put back to `vPREV`
    (`git checkout vPREV -- electron build`, one throwaway commit there), and only if `pnpm-lock.yaml` is unchanged.
    When they lean on Electron (a new control-server route, a new preload call), skip the patch.
- Check: `curl -sL https://github.com/aimhuge/weft/releases/download/patch-latest/patch.json` names `PREV+<sha>`.
  A full update later clears a staged patch on its own (`stagedPatch()` in `electron/server-patch.cjs`).

## 3. Bump the version

- First `git fetch origin` and `gh release list -R aimhuge/weft -L 1`: another Mac may have released since this one last
  pulled. If `origin/main` is ahead, put this Mac's commits on top of it (temporary index, as above) and take the next
  version after the published one; a local tag that already exists on the remote is refused at push.
- Set `"version"` in `package.json` and commit it alone (`chore(release): X.Y.Z`). Weft then commits that version's
  CHANGELOG section itself (`docs(changelog): X.Y.Z`) and says so in the hook note. Wait for that note; tagging before it
  tags the commit without notes.
- A bump Weft didn't see: `pnpm changelog:release X.Y.Z`.

## 4. The "What's new" splash

- `node scripts/release-splash.mjs X.Y.Z --dry-run` asks the Copywriter (its soul from `lib/agents-built-in.json`, the
  CHANGELOG section as the brief) for up to three short lines. Read them; run again without `--dry-run` to write them
  into `lib/release-splashes.json`. A release with a video: `--video /whats-new/X.Y.Z.mp4`, with the mp4 in `public/whats-new/`.
- A patch nobody would notice can skip it: no entry, no splash.
- Commit `lib/release-splashes.json` (`docs(splash): X.Y.Z`) before tagging, so the build carries it.

## 5. Tag and push

- `git tag vX.Y.Z` on HEAD (the notes commit, or the splash commit after it), then `git push origin main` and
  `git push origin vX.Y.Z` (aimhuge/weft).
- The tag starts `.github/workflows/release.yml`. The repo has no signing secrets, so cancel that run:
  `gh run list -R aimhuge/weft -w release.yml -L 1`, then `gh run cancel <id> -R aimhuge/weft`.

## 6. Build and sign

- `scripts/package-remote.sh --check` (a mini reachable, the Flexbike Developer ID in this keychain).
- The script rsyncs the **working tree**, so another card's uncommitted edits would ship in the build but not in the tag.
  If `git status` shows any after your commits, build from a clean checkout of the tag: `git worktree add --detach <dir> vX.Y.Z`,
  `cp -cR node_modules <dir>/` (APFS clone, ~15 s) and `cp -c .env.local <dir>/`, run `<dir>/scripts/package-remote.sh`,
  publish from `<dir>/dist`, then `git worktree remove --force <dir>`.
- `NODE_ENV=production scripts/package-remote.sh` in the background, logging to a file outside the repo (~10 minutes:
  the Next build on m1mini, then electron-builder packs and signs here). Watch it with a Monitor on `^==|error|exit`.
- It ends with `dist/Weft-X.Y.Z-arm64.dmg` and `.zip`, `codesign` saying "satisfies its Designated Requirement", and
  "not notarized" while `APPLE_API_KEY_ID`, `APPLE_API_ISSUER` and `APPLE_API_KEY_P8` are blanks in the vault.

## 7. Publish (the full update)

- `node scripts/release-feed.mjs X.Y.Z dist --zip dist/Weft-X.Y.Z-arm64.zip` writes `dist/update.json` and `dist/release-notes.md`.
  The zip's sha256 and size go into the feed, which Squirrel checks: it's what proves the installed app is the published one.
- `gh release create vX.Y.Z -R aimhuge/weft --title "Weft X.Y.Z" --notes-file dist/release-notes.md dist/Weft-X.Y.Z-arm64.dmg dist/Weft-X.Y.Z-arm64.zip dist/update.json`
- Publishing starts `.github/workflows/windows.yml` (the Windows installer, ~20 minutes): `gh run list -R aimhuge/weft -w windows.yml -L 1`.
  Don't cancel it with release.yml's run. When it's green the release carries `Weft-Setup-X.Y.Z-x64.exe` and `-arm64.exe`, their `.blockmap`s
  and `latest.yml` + `latest-arm64.yml`, and `curl -sL https://github.com/aimhuge/weft/releases/latest/download/latest.yml` names X.Y.Z.
  If it failed, the Mac release still stands; rerun it with `gh workflow run windows.yml -R aimhuge/weft -f tag=vX.Y.Z`.
- Check: `curl -sL https://github.com/aimhuge/weft/releases/latest/download/update.json` names X.Y.Z. Installed Wefts
  check 30s after launch and every 4 hours, or now with Weft → (or File →) Check for Updates….

## 8. weft.zip

- The home page and `weft.zip/download` read the feed through `lib/home-release.ts` (Next's "minutes" cache), so they
  follow within a couple of minutes with no deploy. Check: `curl -sI https://weft.zip/download | grep -i location`
  points at the X.Y.Z dmg. A deploy older than that change can lag up to an hour; a production redeploy is the user's call.

## Wrap up

Show the release page in the pane, and say what shipped: version, signed or notarized, the splash lines, and anything
skipped (CI cancelled, not notarized), and whether a server patch went out first (its build, or why there was none).
