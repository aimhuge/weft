// The updater with Electron's own pieces: Squirrel, dialogs, a notification, and the board's running count.
//
// Kept apart from updater.cjs, which holds the update's own logic and knows nothing about Electron: this file is the
// wiring, and the state machine there is the thing worth reading on its own.
const { createUpdater } = require("./updater.cjs");

function createAppUpdater({ getServer, onChange, openWindow }) {
  const { armRestart } = require("./restart-when-idle.cjs");
  const { READ_HEADERS } = require("./server-read.cjs");
  const { BaseWindow, Notification, app, autoUpdater, dialog, powerMonitor, shell } = require("electron");
  let shown = null; // the last notification, held so its click handlers outlive garbage collection
  const updater = createUpdater({
    currentVersion: app.getVersion(),
    packaged: app.isPackaged,
    autoUpdater,
    // Windows: electron-updater and latest.yml in Squirrel's place (updater-win.cjs).
    ...require("./updater-win.cjs").windowsUpdaterOptions(),
    countRunning: async () => {
      const server = getServer();
      if (!server) return null;
      const { cards } = await (await fetch(`${server.url}/api/cards`, READ_HEADERS)).json();
      return cards.filter((card) => card.column === "running").length;
    },
    ask: async (message, detail) => {
      const buttons = ["Restart When Idle", "Restart Now", "Not Now"];
      const { response } = await dialog.showMessageBox({ type: "question", message, detail, buttons, defaultId: 0, cancelId: 2 });
      return ["idle", "now", null][response];
    },
    restartWhenIdle: async () => {
      const error = await armRestart(getServer(), "update");
      if (error) dialog.showMessageBox({ type: "warning", message: "Couldn't wait for the threads to finish", detail: error });
    },
    tell: (message, detail) => dialog.showMessageBox({ type: "info", message, detail }),
    notify: (title, body, on = {}) => {
      if (!Notification.isSupported()) return;
      shown = new Notification({ title, body, actions: on.install ? [{ type: "button", text: "Restart Now" }] : [] });
      if (on.open) shown.on("click", on.open);
      if (on.install) shown.on("action", on.install);
      shown.show();
    },
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    openExternal: (url) => shell.openExternal(url),
    // quitAndInstall closes every window first, and the board's close handler only hides it; destroying skips that.
    onBeforeInstall: () => BaseWindow.getAllWindows().forEach((w) => w.destroy()),
    onChange,
    openWindow,
  });
  // Server patches between versions (patcher.cjs): they share the running count and the restart when idle, and wait
  // while a full update is downloading or ready.
  const { createAppPatcher } = require("./patcher-app.cjs");
  const { versionLabel } = require("./server-patch.cjs");
  const patcher = createAppPatcher({
    getServer,
    countRunning: () => updater.countRunning(),
    restartWhenIdle: async () => armRestart(getServer(), "relaunch"),
    busy: () => ["downloading", "ready"].includes(updater.state().phase),
    onChange,
  });
  return {
    ...updater,
    patcher,
    start: () => (updater.start(), patcher.start()),
    stop: () => (updater.stop(), patcher.stop()),
    info: () => ({ ...updater.info(), running: versionLabel(app), patch: patcher.state() }),
  };
}

module.exports = { createAppUpdater };
