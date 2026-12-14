// Updates: Weft checks GitHub Releases for a newer version at launch and every few hours.
//
// Each release carries update.json (scripts/release-feed.mjs writes it), in the static JSON format macOS's
// own updater (Squirrel.Mac, Electron's built-in autoUpdater) reads. A signed build downloads the release zip
// itself — Squirrel reports no download progress, and the Software Update window shows a bar — and then hands
// the file to Squirrel over a localhost proxy (update-download.cjs), so Squirrel still does the signed install.
// The app menu then offers "Restart to Update", and the update also lands on the next quit. An unsigned build,
// or any Squirrel failure, falls back to "Download Weft X…", which opens the release page. A ready update
// installs on its own only when nobody would notice: no thread running and nobody at the Mac for AWAY_SECONDS.
// A click asks first when threads are running.
// Dev mode never checks on its own (`npm run desktop` updates with git pull). Windows swaps Squirrel for
// electron-updater's NSIS updater and update.json for latest.yml (updater-win.cjs).
const FEED = process.env.WEFT_UPDATE_FEED || "https://github.com/aimhuge/weft/releases/latest/download/update.json";
const RELEASES = "https://github.com/aimhuge/weft/releases";
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
const FIRST_CHECK_MS = 30_000; // after launch, out of the board's way
const BUSY = new Set(["checking", "downloading", "ready"]); // phases a new check would only disturb
const AWAY_SECONDS = 10 * 60; // no keyboard or mouse for this long, and a ready update installs itself
const QUIET_CHECK_MS = 60_000;
// The release zip's download and the localhost server Squirrel fetches it from (update-download.cjs).
const { downloadToFile, releaseZipUrl, releaseZipDigest, createProxyServer } = require("./update-download.cjs");

// -1, 0 or 1 for semver-ish "1.2.3" strings; a prerelease ("1.2.3-beta.1") sorts before its release.
function compareVersions(a, b) {
  const split = (v) => {
    const [core, pre = ""] = String(v).replace(/^v/, "").split("-", 2);
    return { nums: core.split(".").map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const x = split(a);
  const y = split(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

// The release a feed offers over `current`, or null when there's nothing newer (or the feed is malformed).
function newerRelease(feed, current) {
  const version = feed?.currentRelease;
  if (typeof version !== "string" || compareVersions(version, current) <= 0) return null;
  const entry = (feed.releases || []).find((r) => r?.version === version);
  return {
    version,
    notes: entry?.updateTo?.notes || "",
    page: typeof feed.page === "string" ? feed.page : `${RELEASES}/tag/v${version}`,
  };
}

// The app menu item for an update state, or null when there's nothing to say.
function menuItem(state, { install, download, check }) {
  switch (state.phase) {
    case "ready":
      return { label: `Restart to Update to ${state.version}`, click: install };
    case "downloading":
      return { label: `Downloading Weft ${state.version}…`, enabled: false };
    case "available":
      return { label: `Download Weft ${state.version}…`, click: download };
    case "checking":
      return { label: "Checking for Updates…", enabled: false };
    default:
      return { label: "Check for Updates…", click: check };
  }
}

// Fetches the release feed and picks the release it names, when it's newer than what's running.
// Returns { release, feedBody }, or { error } when the feed couldn't be read.
// Kept out of createUpdater so that function doesn't grow past the complexity the linter allows.
async function readFeed({ fetchJson, feed, currentVersion }) {
  try {
    const feedBody = await fetchJson(feed);
    return { release: newerRelease(feedBody, currentVersion), feedBody };
  } catch (err) {
    return { error: String(err.message || err) };
  }
}

// Asks whether to restart now with `running` threads in flight, or to wait for them.
// True means "restart now"; false means "wait" (the server's restart-when-idle takes it from there).
// Kept out of createUpdater so that function doesn't grow past the complexity the linter allows.
async function askAboutRunning(running, { ask, restartWhenIdle }) {
  const what = running === 1 ? "1 thread is" : `${running} threads are`;
  const choice = await ask(`${what} still running`, "Restarting now stops them mid-turn. Restart when they finish, and nothing new starts until then.");
  if (choice === "idle") {
    await restartWhenIdle();
    return false;
  }
  return choice === "now";
}

// Downloads the release zip, so the window can show a progress bar, then serves it to Squirrel over localhost:
// Squirrel's own downloader reports no progress, so the bytes are fetched once, by us, and handed over the loopback.
// Squirrel still does the installing, which is what keeps its signing and atomic swap.
//
// Kept out of createUpdater so that function doesn't grow past the complexity the linter allows.
async function downloadAndServeToSquirrel({ release, feedBody, downloadZip, proxy, autoUpdater, onProgress, listen, keep }) {
  const zipUrl = releaseZipUrl(feedBody, release.version);
  if (!zipUrl) throw new Error("the update feed names no download for this release");
  listen();
  const file = await downloadZip(zipUrl, { onProgress });
  // The release feed's hash and size, when it gave them: checked here, before Squirrel is handed anything, so a
  // broken download says so in plain words instead of failing somewhere inside Squirrel.
  const digest = releaseZipDigest(feedBody, release.version);
  checkDigest(file, digest);
  const server = proxy({
    file: file.path,
    version: release.version,
    size: file.bytes,
    notes: release.notes || "",
    sha256: digest.sha256,
  });
  const local = await server.listen();
  // Only the newest proxy is of any use: an earlier download's Squirrel has already taken its file.
  keep(server);
  // Squirrel reads the feed from here now, and downloads the zip from the same place. The proxy serves the static
  // release format ({ currentRelease, releases }), which Squirrel reads only with serverType "json": without it
  // Squirrel expects a bare { url } and fails every update (0.9.8 to 0.9.10 shipped that way).
  autoUpdater.setFeedURL({ url: local.url, headers: local.headers, serverType: "json" });
  autoUpdater.checkForUpdates();
}

// Throws when the downloaded zip isn't the one the feed names: a wrong size or a wrong sha256.
function checkDigest(file, digest) {
  if (digest.size && file.bytes !== digest.size) {
    throw new Error(`the download was ${file.bytes} bytes, not the release's ${digest.size}`);
  }
  if (digest.sha256 && file.sha256 && file.sha256.toLowerCase() !== digest.sha256.toLowerCase()) {
    throw new Error("the download doesn't match the release's checksum");
  }
}

// The progress the bar draws from, put on the state as the bytes arrive.
function progressOntoState(state, set) {
  return ({ received, total }) => {
    if (state.phase === "downloading") set({ ...state, received, total });
  };
}

// The updater's defaults, applied outside createUpdater rather than as default values in its parameter list:
// every default value counts toward the function's complexity, and a list this long would push it past the limit.
// These are the seams a test swaps: the feed's reader, the running count, the download and the proxy.
const DEFAULTS = {
  fetchJson: async (url) => {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`update feed: HTTP ${res.status}`);
    return res.json();
  },
  countRunning: async () => null,
  // With threads running: "idle" restarts once they finish, "now" cuts them off, anything else waits.
  ask: async () => "now",
  // Arms the server's restart when idle to install the update (lib/restart-when-idle.ts).
  restartWhenIdle: async () => {},
  tell: () => {},
  notify: () => {},
  openExternal: () => {},
  onBeforeInstall: () => {},
  // Runs when the app comes back up in a bundle an update just replaced: the new bundle's
  // dependency trees are installed here, so a thread that needs pnpm finds it installed
  // (electron/toolchain-install.cjs).
  onUpdated: () => {},
  onChange: () => {},
  // Seconds since the last keyboard or mouse input on this Mac (Electron's powerMonitor).
  idleSeconds: () => 0,
  // The Software Update window (update-window.cjs): when given, the menu item opens it instead of acting.
  openWindow: null,
  feed: FEED,
  // The release zip's download, and the localhost server that hands it to Squirrel (update-download.cjs).
  // Both are given here so a test can stand in for the network.
  downloadZip: downloadToFile,
  proxy: createProxyServer,
  log: console,
};

function createUpdater(options) {
  const {
    currentVersion,
    packaged,
    autoUpdater,
    fetchJson,
    countRunning,
    ask,
    restartWhenIdle,
    tell,
    notify,
    openExternal,
    onBeforeInstall,
    onUpdated,
    onChange,
    idleSeconds,
    openWindow,
    feed,
    downloadZip,
    proxy,
    log,
  } = { ...DEFAULTS, ...options };
  let state = { phase: "idle" };
  let timer = null;
  let squirrelReady = false;
  let quietTimer = null;
  const proxyServers = []; // the localhost servers handing a downloaded zip to Squirrel

  function set(next) {
    state = next;
    onChange(state);
  }

  // The install couldn't happen here: offer the release page, and keep the reason so the window can say it.
  function fallBack(release, err) {
    const reason = err ? String(err.message || err) : null;
    if (reason) log.warn?.(`Weft updater: ${release.version}: ${reason}; offering the download instead`);
    set({ ...found(release), phase: "available", ...(reason && packaged ? { error: reason } : {}) });
  }

  // What a check found, carried through every phase after it so the update window can show it.
  function found(release) {
    return { version: release.version, page: release.page, notes: release.notes || "", checkedAt: Date.now() };
  }

  // Keeps the newest localhost server and closes the older ones: an earlier download's Squirrel has already
  // taken its file, so its server has nothing left to serve.
  function keepProxy(server) {
    while (proxyServers.length) proxyServers.pop().close();
    proxyServers.push(server);
  }

  // Squirrel's events move the state from here on. Listened to once, before the first download.
  function listenToSquirrel() {
    if (squirrelReady) return;
    squirrelReady = true;
    autoUpdater.on("update-downloaded", () => {
      log.info?.(`Weft updater: ${state.version} is downloaded and ready to install`);
      set({ ...state, phase: "ready" });
      const body = "Weft restarts into it once no threads are running and you've stepped away. Or restart now.";
      notify(`Weft ${state.version} is ready`, body, { install: () => install(), open: openWindow });
      watchForQuiet();
    });
    autoUpdater.on("error", (err) => {
      if (state.phase === "downloading") fallBack(state, err);
    });
    autoUpdater.on("before-quit-for-update", onBeforeInstall);
  }

  // Downloads the release zip here, so the window can show a progress bar, then serves it to Squirrel over
  // localhost: Squirrel's own downloader reports no progress, so the bytes are fetched once, by us, and handed
  // over the loopback. Squirrel still does the installing, which is what keeps its signing and atomic swap.
  function downloadThenServe(release, feedBody) {
    return downloadAndServeToSquirrel({
      release,
      feedBody,
      downloadZip,
      proxy,
      autoUpdater,
      listen: listenToSquirrel,
      onProgress: progressOntoState(state, set),
      // Only the newest proxy is of any use: an earlier download's Squirrel has already taken its file.
      keep: keepProxy,
    });
  }

  // `manual` is the menu's "Check for Updates…": it says what it found, even "you're up to date".
  async function check({ manual = false } = {}) {
    if (BUSY.has(state.phase)) return state;
    const say = manual ? tell : () => {};
    const before = state;
    set({ phase: "checking" });
    const { release, feedBody, error } = await readFeed({ fetchJson, feed, currentVersion });
    if (error) {
      set(before.phase === "available" ? before : { phase: "idle", error, checkedAt: Date.now() });
      say("Couldn't check for updates", error);
      return state;
    }
    if (!release) {
      set({ phase: "idle", upToDate: true, checkedAt: Date.now() });
      say("You're up to date", `Weft ${currentVersion} is the newest version.`);
      return state;
    }
    if (packaged && autoUpdater) {
      set({ ...found(release), phase: "downloading" });
      // A failed download offers the release page instead, so the update can still be had by hand.
      await downloadThenServe(release, feedBody).catch((err) => fallBack(release, err));
    } else fallBack(release);
    if (state.phase === "available") say(`Weft ${release.version} is out`, "Choose Download in the Weft menu to get it.");
    return state;
  }

  async function install() {
    if (state.phase !== "ready") return false;
    const running = await countRunning().catch(() => null);
    if (running > 0 && !(await askAboutRunning(running, { ask, restartWhenIdle }))) return false;
    return installNow();
  }

  // Once an update is ready, installs it the first time nothing runs and nobody's at the Mac: a restart no one sees.
  function watchForQuiet() {
    if (quietTimer) return;
    quietTimer = setInterval(() => installWhenQuiet().catch(() => {}), QUIET_CHECK_MS);
  }

  async function installWhenQuiet() {
    if (state.phase !== "ready" || idleSeconds() < AWAY_SECONDS) return false;
    const running = await countRunning().catch(() => null);
    if (running !== 0) return false; // a count the server couldn't give is busy, never idle
    return installNow();
  }

  // Restarts into the downloaded update without asking: the server's restart when idle calls this once nothing runs.
  function installNow() {
    if (state.phase !== "ready") return false;
    onBeforeInstall();
    autoUpdater.quitAndInstall();
    return true;
  }

  function download() {
    if (state.page) openExternal(state.page);
  }

  function start() {
    if (!packaged || timer) return;
    timer = setTimeout(function tick() {
      check().catch(() => {});
      timer = setTimeout(tick, CHECK_EVERY_MS);
    }, FIRST_CHECK_MS);
  }

  function stop() {
    clearTimeout(timer);
    clearInterval(quietTimer);
    timer = null;
    quietTimer = null;
    // The proxy servers go with the updater: they only exist to hand a downloaded zip to Squirrel.
    while (proxyServers.length) proxyServers.pop().close();
  }

  return {
    check,
    install,
    installNow,
    installWhenQuiet,
    download,
    start,
    stop,
    state: () => state,
    countRunning,
    // Everything the update window draws (electron/update-view.cjs turns it into words and buttons).
    info: () => ({ state, currentVersion, packaged, feed }),
    menuItem: () => {
      const item = menuItem(state, { install: () => install(), download, check: () => check({ manual: true }) });
      if (!openWindow) return item;
      const click = () => {
        openWindow();
        if (state.phase === "idle") check().catch(() => {});
      };
      return { ...item, enabled: true, click };
    },
  };
}

// The updater with Electron's own pieces lives in updater-app.cjs, so this file stays the update's own logic.
module.exports = {
  createUpdater, compareVersions, newerRelease, menuItem, FEED, CHECK_EVERY_MS, FIRST_CHECK_MS, AWAY_SECONDS, QUIET_CHECK_MS,
};
