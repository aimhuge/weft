// What the Software Update window (update-window.cjs) says for an updater state: a headline, a line under
// it, the release notes and the buttons. Pure, so the window's page only draws what this returns.
const { notesBlocks } = require("./release-notes.cjs");

const CHECK_HOURS = 4;

function ago(at, now) {
  const mins = Math.round((now - at) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

// A failed check in plain words: a 404 on the feed means no release carries update.json yet.
function errorDetail(error) {
  if (/HTTP 404/.test(error)) return "No Weft release is published on GitHub yet, so there's nothing to download.";
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|network/i.test(error)) return "GitHub couldn't be reached. Check the connection and try again.";
  return error;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// How far the download has got, as the numbers a bar is drawn from: how much has arrived, how much there is in all,
// and the percentage (null when the size is unknown, so the bar can run without a number on it).
function progress(state) {
  if (state.phase !== "downloading") return null;
  const received = Number(state.received) || 0;
  const total = Number(state.total) || 0;
  const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null;
  return { received, total, percent };
}

// The size of the download, in words: "12.4 MB of 98.1 MB".
function sizeLabel(bytes) {
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

// Dev mode follows origin/main (dev-update.cjs): commits, a fast-forward and a restart, not release downloads.
function devHeadline(state, currentVersion) {
  const n = state.commits || 0;
  switch (state.phase) {
    case "checking":
      return { tone: "busy", title: "Checking for updates…", detail: "Fetching main from GitHub." };
    case "pulling":
      return { tone: "busy", title: `Updating to ${plural(n, "new commit")}…`, detail: "Fast-forwarding this checkout, and installing packages when the lockfile moved." };
    case "available":
      return { tone: "new", title: `${plural(n, "new commit")} on main`, detail: "Update Now fast-forwards this checkout. Your uncommitted work stays as it is." };
    case "ready":
      return {
        tone: "new",
        title: state.version ? `Weft ${state.version} is pulled` : "Restart to finish updating",
        detail: "Weft's app code changed, so it needs a restart. It waits for running threads to finish.",
      };
  }
  if (state.error) return { tone: "error", title: "Couldn't update", detail: errorDetail(state.error) };
  if (state.pulled) return { tone: "ok", title: `Updated: ${plural(state.pulled, "commit")}`, detail: "The board picks the changes up on its own; no restart needed." };
  if (state.upToDate) return { tone: "ok", title: "You're up to date", detail: `This checkout is on the newest main.` };
  return { tone: "idle", title: `Weft ${currentVersion}`, detail: "Dev mode follows main on GitHub, checking at launch and every 4 hours." };
}

function devButtons(state) {
  const check = (label = "Check Now") => ({ action: "check", label });
  switch (state.phase) {
    case "checking":
    case "pulling":
      return [{ ...check(), disabled: true }];
    case "available":
      return [check("Check Again"), { action: "pull", label: "Update Now", primary: true }];
    case "ready":
      return [
        { action: "close", label: "Later" },
        { action: "install", label: "Restart to Update", primary: true },
      ];
  }
  return [{ ...check(state.error ? "Try Again" : "Check Now"), primary: true }];
}

// Why a found release wasn't installed: a packaged build only lands here when its own install failed, and says why.
function availableDetail(state, packaged) {
  if (!packaged) return "Dev mode updates with git pull. The release page has the app build.";
  const why = state.error ? ` (${state.error})` : "";
  return `Weft couldn't install it on its own${why}. Check Again retries, or Download… gets it from the release page.`;
}

function headline(state, currentVersion, packaged) {
  const v = state.version;
  switch (state.phase) {
    case "checking":
      return { tone: "busy", title: "Checking for updates…", detail: "Asking GitHub Releases for the newest Weft." };
    case "downloading": {
      const p = progress(state);
      const detail = p?.total
        ? `${sizeLabel(p.received)} of ${sizeLabel(p.total)} downloaded. You can close this window; it keeps going.`
        : "It downloads in the background. You can close this window.";
      return { tone: "busy", title: `Downloading Weft ${v}…`, detail };
    }
    case "ready":
      return { tone: "new", title: `Weft ${v} is ready`, detail: "Weft restarts into it on its own once no threads are running and you've been away for 10 minutes. Or restart now: with threads running, Weft asks whether to wait for them." };
    case "available":
      return {
        tone: "new",
        title: `Weft ${v} is out`,
        detail: availableDetail(state, packaged),
      };
  }
  if (state.error) return { tone: "error", title: "Couldn't check for updates", detail: errorDetail(state.error) };
  if (state.upToDate) return { tone: "ok", title: "You're up to date", detail: `Weft ${currentVersion} is the newest version.` };
  return {
    tone: "idle",
    title: `Weft ${currentVersion}`,
    detail: packaged
      ? `Weft checks for updates at launch and every ${CHECK_HOURS} hours.`
      : "Dev mode doesn't check on its own: git pull updates it. Check Now asks GitHub anyway.",
  };
}

function buttons(state) {
  const check = (label = "Check Now") => ({ action: "check", label });
  switch (state.phase) {
    case "checking":
      return [{ ...check(), disabled: true }];
    case "downloading":
      return [{ action: "close", label: "Close" }];
    case "ready":
      return [
        { action: "close", label: "Later" },
        { action: "install", label: "Restart to Update", primary: true },
      ];
    case "available":
      return [check("Check Again"), { action: "download", label: "Download…", primary: true }];
  }
  if (state.error) return [{ action: "releases", label: "Releases on GitHub" }, { ...check("Try Again"), primary: true }];
  return [{ ...check(), primary: true }];
}

// `running` is the version with its server patch, when one runs ("0.6.7+abc123", server-patch.cjs).
// `dev` is a checkout following main (dev-update.cjs).
function updateView({ state, currentVersion, packaged, running = null, dev = false }, now = Date.now()) {
  const latest = dev ? (state.target ? `main @ ${state.target}` : "") : state.version ? `Weft ${state.version}` : "";
  return {
    ...(dev ? devHeadline(state, currentVersion) : headline(state, currentVersion, packaged)),
    current: `Weft ${running || currentVersion}${packaged ? "" : " (dev)"}`,
    latest,
    notes: state.notes || "",
    // The notes as headings, items and paragraphs (release-notes.cjs), which the page draws with textContent.
    notesBlocks: notesBlocks(state.notes),
    checked: state.checkedAt ? `Checked ${ago(state.checkedAt, now)}` : "Not checked yet",
    buttons: dev ? devButtons(state) : buttons(state),
    // What the progress bar draws: null unless a download is running.
    progress: progress(state),
  };
}

module.exports = { updateView, errorDetail, ago, progress, sizeLabel };
