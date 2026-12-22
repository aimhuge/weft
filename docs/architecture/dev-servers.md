# Dev servers and Services

Weft owns the dev servers threads run, instead of each one living inside the thread that started it.

## Why

A thread that starts `pnpm dev` with Bash `run_in_background` puts the server in its CLI's process group
(`lib/cli-process.ts`). That server keeps the idle CLI open (`lib/task-ledger.ts` `hasLiveTasks`), dies when the
CLI closes (a Weft restart), and sits in the thread's task strip as "1 task running" with no other home.

## How

- `lib/devserver-runs.ts`: the registry — one run per card (`runs`, keyed by card id) — and the shape of a run.
  It sits apart from `lib/devserver.ts` so that a reader which only wants to know where a card's server answers
  (the `<weft-env>` block, `lib/turn-env.ts`) doesn't import this module's process machinery and the whole runner
  graph behind it (`lib/turn-env-imports.test.ts` keeps the reader light). Both modules share the one registry, so a
  server started by one is the object the other reads.

- `lib/devserver.ts`: one run per card, spawned detached in its own process group with
  the vault's development values (`lib/secret-run.ts` `devSecrets`). Each run keeps its command, folder, url,
  card title and start time; `startDev`, `stopDev`, `restartDev`, `devStatus`. Weft stops them all when it exits.
  The plain (no-vault) launch path parses the command into argv (`splitCommand`, quote-aware) and calls
  `spawn(bin, args, { shell: false })` — a command containing shell metacharacters
  (`| & ; < > \` $ ( ) { } \`) is refused outright with a clear error, so a launcher from
  `lib/dev-commands.ts` can never travel through a shell. The vault launch path already takes a
  structured `{ bin, args }` from `secret-run`, so this only applies to user-supplied commands.
  `startDev` refuses a command that would start a second Weft in Weft's own folder (`startsWeft`, from
  `lib/restart-guard.ts` `restartTarget`): its `dev` script frees port 1024 first, killing the board every card runs
  on. That covers the devservers tool, review tours and the Services drawer's Start.
- `lib/devserver-tools.ts`: `mcp__devservers__start` (command, url, cwd inside the project; reuses a live run with
  the same folder and command so two cards don't fight over a port; waits up to 60s for the url), `status`
  (the whole list) and `stop`. `DEVSERVERS_PROMPT` in every thread's system prompt (`lib/weft-prompts.ts`) and
  `/weft:preview` step 3 point threads at it. Trusted, so no permission prompt (`lib/board-tools-trust.ts`).
- The review tour's `dev` command goes through the same runs (`app/api/cards/[id]/dev`), with the tour's url.
  Its panel (`components/ReviewPanelDevServer.tsx`) polls every 3s and never navigates on a flap: it opens the current step once, only if the server was down when the tour opened, and only over a blank pane or that step's own failed page. One missed check doesn't count as down unless the run crashed; `reachable` waits 5s, since a compiling `next dev` answers late.
- Services checks loopback ports with TCP and shares in-flight checks for the same origin. A refresh skips timer ticks and focus events while it waits. Explicit startup and review checks still use HTTP.
- `lib/devserver-list.ts` `listDev()`: every Weft run (probed in parallel), plus running background shell tasks a
  thread still started the old way (`lib/tasks.ts` `isDevServerTask`, a pattern on the task's description; its url
  parsed from "port 4001" or "localhost:4001"). Those are stop-only: stopping goes through `lib/task-stop.ts`.
- `app/api/devservers`: GET the list, POST `{ action: "stop" | "restart", cardId, taskId? }`.
- The rail's 🖥 drawer is now **Services** (below); dev servers are rows in it with their url, Restart (Start once it
  died) and End.
- `lib/tasks-view.ts` leaves running dev-server tasks out of the thread's task strip and the card's ⑂ count.

## Services

The 🖥 drawer lists every process Weft spawned, not only dev servers, with CPU and memory.

- `lib/services-snapshot.ts` `listServices()`: one `ps -axo pid=,ppid=,pgid=,%cpu=,rss=,etime=,command=` (~30 ms),
  plus what the server knows: each session's CLI pid (`CliProcess.pid`, `lib/cli-process.ts`) and session id, warm
  spares, and `lib/devserver.ts` runs. `listDev()` adds dev servers that aren't running (Start) and ones threads run
  in their own CLI (`task`, stop-only; their CPU counts under that CLI).
- `lib/services.ts` `buildServices()` (pure): finds the root (the highest ancestor of the Next server that is still
  Weft: Electron main in the app, `next dev` alone), walks down, and starts a service at each process it knows (a
  thread CLI by pid, else by the `--resume`/`--session-id` in its command line, so CLIs started before an update
  still find their card; a dev server by pid). Electron, its helpers, the Next server and its Turbopack workers are
  `weft`; another child of Electron main is a `terminal` (the drawer's node-pty shells); anything else is `other`.
  Every process below a service belongs to it, so a CLI's row sums its Bash commands, test runs and subagents.
  The snapshot's own `ps` is left out.
- `lib/services-kill.ts`: End on a `cli` closes its session (`endSession`, as keep-alive would), a `dev` stops its run,
  a `task` stops its task, anything else gets SIGTERM per process (children first) and SIGKILL after 2s. Ending a
  process that leads a service ends the service; one inside it gets SIGTERM/SIGKILL alone. Anything in `weft` is
  refused (403): ending the server or Electron would cut every thread off.
- `app/api/services`: GET the list and `machine` (`machineInfo()`: `os.cpus().length` and `os.totalmem()`), POST `{ action: "kill", id | pid }` or `{ action: "restart", id: "dev:<cardId>" }`.
- `lib/use-services.ts` + `lib/services-view.ts` + `lib/services-prefs.ts` + `components/ServicesDrawer.tsx`: the
  drawer. The header has the total out of this Mac ("2.8 of 10 cores · 7.9 GB of 16 GB", its tooltip the share in %)
  and the refresh rate (1, 2, 5, 10, 30s or paused; cookie
  `weft-services-refresh`, default 2s); closed, it polls every 30s for the icon's count (services running, Weft
  itself not counted). With a project picked, services from other folders hide; Weft, terminals and other commands
  have no folder and always show. Under the header, `components/ServicesSummary.tsx` draws `summarize()`
  (`lib/services-summary.ts`): a CPU bar and a memory bar against the whole Mac, one slice per kind, a legend with each
  kind's cores and memory, and the busiest service (1% CPU or more) plus the biggest by memory when that's another one.
  CPU is ps's `%cpu` (100% is one core, a decaying average); memory is RSS.

## Dev servers section

The top of the Services drawer, above the usage summary (`components/DevLaunchers.tsx`), starts and stops a working folder's dev server by hand.

- `lib/dev-commands.ts` `detectDevCommands(folder)`: reads, never runs. `package.json` scripts named dev, start, serve,
  develop, preview or storybook, or whose body runs a server (`next dev`, `vite`, `astro dev`, `wrangler dev`, …), run
  with the folder's package manager (`packageManager`, else the lockfile: pnpm, yarn, bun, npm); a Procfile's `web:`;
  `bin/dev`, `bin/rails server`, `manage.py runserver` (with `.venv/bin/python` when there); deno tasks; a Makefile
  dev/run/serve/start target; `npx wrangler dev` when nothing else. The url comes from a port flag or `PORT=` in the
  script, else in the file it hands off to (`sh scripts/dev.sh`), else the framework's default port. Three at most.
- `lib/dev-launchers.ts`: working folders are the non-archived cards' folders minus Weft's own (`process.cwd()`).
  Weft's own folder, when a card works in it, comes last as `{ self: true }`: never probed, never launched
  (`launch` still refuses it, and `pnpm dev` would free port 1024 by killing this board); its row reads "Weft itself" and links
  its `url` (`http://127.0.0.1:$PORT`, else the dev script's) through `window.weft.openExternal`, since the pane refuses Weft's own server.
  A run keyed by a card id (a thread's `mcp__devservers__start`) carries `cardId` and `title`, so the row's "· by …" opens it.
  `listLaunchers()` pairs each command with the run serving it (`runFor`: same cwd and command, live first), probing
  its url; with no run, a url that already answers is flagged `answering`. `launch(cwd, command)` only runs a command
  `detectDevCommands` names in a working folder (else `LaunchRefused`, 403): a live run is restarted (`restartDev`),
  anything else starts under the ended run's key or `folder:<cwd>`. It answers `started` or `restarted`.
- `Run.restarts` counts `restartDev` calls; the row shows "Restarted 23:41 · 2×".
- `GET /api/services` returns `launchers` beside `services`; `POST { action: "launch", cwd, command }`.
- One row per folder; a folder with several commands gets a `<select>` (`pickCommand`: the pick, else a live one, else
  the first). After a click a "✓ Started" / "✓ Restarted" / "✓ Stopped" chip shows for 4s. **Stop** shows beside
  Restart on a live run and ends it through the drawer's kill (`kill({ id: run.id })`, `lib/services-kill.ts` → `stopDev`).
- In the services list below, a row whose `cardId` is still on the board names its card as a button (`ServiceName`),
  which opens it through the rail's `onOpenCard`.

## On a worker

Built 2026-11-02 (migration `20261102190000_worker_tunnels.sql`, not applied). `mcp__devservers__start`, `status` and
`stop` already ran on a worker, spawning in the daemon's process; what was missing was a way for the board to see them.

- **Published** (`lib/worker-dev-servers.ts`): every 10 s the daemon reads `listDev()` and, when it changed, puts up to
  20 rows on its `cloud_workers.dev_servers` (`worker_set_dev_servers`, key-checked, capped at 16 KB): card id, folder name,
  command (inline env values redacted; no card title, since a card travels sealed and the whole workspace reads the
  row), localhost url, state, and the `/t/<id>` address when a tunnel to that server is open.
- **Read** (`lib/worker-dev-list.ts`): `GET /api/services` adds `workers`, your own headless workers' rows read with your
  session (the migration grants `select (dev_servers)`, since the table's grants are per column); a database without
  the column, or signed out, gives none. The worker wrote the row, so an `address` that isn't weft.zip's own
  `/t/<uuid>` is dropped (`lib/tunnel-link.ts`), and `dev.open`'s answer is held to the same check.
- **Shown** (`components/WorkerDevServers.tsx`, under the Dev servers section): "On m1mini", one row per server, filtered
  to the picked project by folder name. **Open** opens the address in the pane when one is open; otherwise it sends the
  `dev.open` host verb (`lib/host-api/dev-servers.ts`, `lib/worker-dev-acts.ts`), which opens a tunnel on the worker
  after your Touch ID on this Mac (tunnels.md#on-a-worker) and answers the address in the command's `result`. It waits
  up to 6 minutes for that, since a person is involved. **Stop** sends `dev.stop`. The pane is the native one, so `/t`
  needs a weft.zip sign-in there once.
- **Log, Restart** (T5, project-hosts.md#drawers-and-mini-apps-on-a-worker-project-t5-as-built): a run Weft started
  also has Log, which sends `dev.log` and draws the run's last 40 lines in the row (key-shaped text hidden, held under
  2,500 bytes for the command's `result`; a second click hides it), and Restart (`dev.restart`, the run's own command
  again; Start once it ended). A server a thread started in its own shell is stop-only, as on the Mac. With a worker
  project picked, only that worker's checkout shows (`lib/worker-dev-view.ts`); with a project on this Mac, a worker's
  checkout of the same name.
- **Locally** the same verbs mount on `POST /api/cards/:id/dev` as `open`, `stop`, `rerun` and `log`.
- **Owner only**: `dev.open` is an owner verb (`OWNER_VERBS`, `lib/host/dispatch.ts`): the worker (and a Mac) run it
  only for a command its owner made, so no other workspace member can raise a Touch ID prompt on the owner's Mac
  (tunnels.md#on-a-worker). There is no `dev.restart` verb; the Mac's `restart` action on `POST /api/cards/:id/dev`
  is behind the local token guard.
- **Locally** the same verbs mount on `POST /api/cards/:id/dev` as `open` and `stop`.
- **The vault's env** (T2): `devSecrets` (`lib/secret-run.ts`) asks the owner's Mac through `lib/worker-dev-env.ts`;
  after a Touch ID on the Mac at every start and restart the development values arrive sealed and go to
  `electron/secret-env.cjs` on its stdin, which redacts them from the log
  ([project-hosts.md](project-hosts.md#the-vault-on-a-worker-t2-as-built)).

## Only through the tracker

A Bash guard (`lib/devserver-guard.ts`, [thread-guards.md](thread-guards.md#dev-server-guard)) turns away a dev server a
thread sends to the background from its own shell, and points at `mcp__devservers__start` with the command, folder and
url filled in. On 2026-11-15 three dev servers threads had started that way (blastcp :4002 at 7.9 GB, plain-dharma :8008
at 5.3 GB and two days old, groovenfill :8080 at 5.1 GB) held about 18 GB, mostly swapped out, and none had a Services row.

## Idle stop

`lib/dev-idle-loop.ts` checks once a minute (`startDevIdle`, started with the server's background work in `lib/copilot.ts`).

- **Cost.** One `netstat -anv -p tcp` (~5 ms: every TCP socket with its process) and the drawer's own `ps` (~10 ms); an
  `lsof -d cwd` only for a listener seen for the first time (`idleState.cwds` caches it by pid). No `top`.
- **Active** (`lib/dev-traffic.ts` `hasVisitor`): a socket established to one of the server's listening ports whose
  other end isn't Weft's own server. Each localhost connection shows twice in netstat, so the client's end names who
  asked: Weft's status probes (each Services refresh, the review panel's poll, `mcp__devservers__start`'s wait) don't
  count, the pane or a browser showing the app does (its HMR socket stays open while the page is). A turn on the run's
  card, or on any card working in its folder, counts too. CPU time doesn't: a probe's render looks like a visit.
- **Idle** (`lib/dev-idle.ts` `track`): 30 minutes (`IDLE_MS`) with neither. A run Weft started is stopped with
  `idleStop` (`lib/devserver.ts`): its process group gets SIGTERM, but the run stays in `runs` marked `idleStopped`, so
  the drawer lists it as stopped with Start, and it comes back on demand: `mcp__devservers__start` (`findDev` skips
  ended runs; `startDev` doesn't reuse an `idleStopped` one), the review tour's `dev.start` (its url no longer answers,
  so it starts the plan's command), the drawer's Start (`restartDev`).
- **No evidence, no stop**: if netstat reads nothing, the tick does nothing.

## Untracked servers

`lib/dev-untracked.ts` `findUntracked` lists dev servers Weft didn't start: a process listening on a port whose folder is
one of the board's and whose launch chain names a dev server (`next-server`, `next dev`, vite, `expo start`, astro,
`pnpm dev`, …). From the listener it climbs to the launcher (node, a package manager, an npm script's `sh -c`), stopping
before an interactive shell, a thread's CLI, a multiplexer, launchd or Weft; that root and everything under it is the
server. Weft's own server is never listed: not its pids (`weftProcess()`), not a next-server in its folder on its port.

- They are Services rows (`id: "untracked:<root pid>"`, kind `other`, `untracked: true`, meta "untracked · app · 2h").
- Idle ones aren't stopped at once (`plan`): the row gets `stopAt` (90 s, `GRACE_MS`) and reads "idle · stops in 62s" with
  **Keep**, and the board shows a toast (`lib/use-idle-stop-toast.ts`, through `RailContext.toast`) whose **Undo** keeps
  it: `POST /api/services { action: "keep", id }` → `keep()` in `lib/dev-idle-state.ts`, for as long as that process lives.
  The closed drawer still polls every 30 s, so the toast lands inside the grace.
- Stopping is `terminate` (`lib/services-kill.ts`): SIGTERM to the tree, children first, SIGKILL after the grace.

## Real memory

The drawer's memory number for a dev server is its footprint (`lib/dev-footprint.ts`): macOS's phys_footprint as
`top -l 1 -stats pid,mem` reads it, RAM plus compressed plus swapped, summed over the server's processes. ps's RSS
leaves a swapped-out server looking small. `top` costs ~0.4 s, so only an open drawer asks (`GET /api/services?footprint=1`),
for every pid in one call, reused for 15 s. Over 3 GB (`HEAVY_KB`) the number is red; its tooltip says which measure it is.
Idle state is folded into the row's second line ("idle 12m", "stopped after 30 idle min"), no new chrome.

## When Weft restarts

A server Weft started shouldn't outlive it, but the old exit hook (`process.on("exit")` in `lib/devserver.ts`) only
runs on a clean exit. A hard kill, a crash, or Next's SIGTERM handler waiting forever on `server.close()` skipped it,
and on 2026-12-13 a card's `next dev` (1.8 GB) lived on under PID 1 after a restart, its secret-env leader gone but
its process group alive. `lib/dev-groups.ts` closes that:

- **The ledger.** Each server's process group is noted in `~/.weft/dev-groups.json` (pgid, start time, command, and
  the Weft server's pid as owner) when it starts.
- **A leader that exits takes its group.** When the spawned leader (the secret-env wrapper or the launcher) exits,
  the rest of its group gets SIGTERM: nothing can see or stop those processes once it's gone. The entry stays until
  the group is empty.
- **The next Weft reaps.** `instrumentation.ts` ends every ledger group whose owner is dead (SIGTERM, SIGKILL 3 s
  later) before the board is served. A group whose leader pid now belongs to a newer process is left alone (its start
  time doesn't match), and a group owned by another live Weft server on the same data folder is kept.

## Stopping one task

Separately, every running row in the task strip has a ■ Stop (`app/api/cards/[id]/tasks/[taskId]/stop` →
`lib/task-stop.ts`): the SDK's `query.stopTask(id)`, after which the CLI's `task_notification` marks it stopped. A
task with no CLI left to ask is marked stopped directly.

## Gaps

- A process that daemonizes (double-forks to PID 1) leaves Weft's tree and the drawer.
- Runs live in the Next server's memory: a Weft restart stops them (as before), and the list starts empty.
- Codex and Goose threads run the same Bash guard through Weft's guard route, but a backgrounding form the shell
  parser can't see (a script file that backgrounds a server, say) still slips past; the idle check then finds it as
  untracked.
- A forgotten browser tab with the app open keeps its HMR socket up, so its server never reads idle.
- The Stop button on the thread still kills background tasks with the turn; declaring the SDK's
  `perTaskStopAffordance` would spare them now that each has its own Stop.
