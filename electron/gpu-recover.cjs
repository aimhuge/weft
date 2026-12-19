// When a Chromium child process dies, write it down and get the window drawing again.
// A GPU process crash (a heavy video page in the pane can cause one) leaves the main window's views
// unpainted: the board shows the desktop through the window while the pane keeps drawing. Chromium
// starts a new GPU process on its own, but a view that isn't redrawn stays blank, so every view in the
// window is re-laid out and told to repaint, and a board whose renderer died is reloaded.
const fs = require("node:fs");
const path = require("node:path");

const SETTLE_MS = 300;

// Only the origin goes in the log: a full pane URL can carry a search or a token.
function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

// Appends one JSON line per crash to <logs>/crashes.log; the packaged app has no other main-process log.
function crashLogger(logsDir, now = () => new Date()) {
  return (entry) => {
    try {
      fs.mkdirSync(logsDir, { recursive: true });
      fs.appendFileSync(path.join(logsDir, "crashes.log"), `${JSON.stringify({ at: now().toISOString(), ...entry })}\n`);
    } catch {
      // A log we can't write must never take the app down with it.
    }
  };
}

// Re-lays out every view in the window (a 1px nudge, then back) and asks each to repaint.
function repaint(win) {
  if (!win || win.isDestroyed?.()) return;
  for (const view of win.contentView?.children ?? []) {
    const bounds = view.getBounds();
    view.setBounds({ ...bounds, width: bounds.width + 1 });
    view.setBounds(bounds);
    const contents = view.webContents;
    if (contents && !contents.isDestroyed()) contents.invalidate();
  }
}

function watchProcesses({ app, getWindow, getBoard, log = crashLogger(app.getPath("logs")), settleMs = SETTLE_MS }) {
  app.on("child-process-gone", (_e, details) => {
    const { type, reason, exitCode, name } = details;
    log({ process: type, reason, exitCode, name });
    if (type !== "GPU" || reason === "clean-exit") return;
    setTimeout(() => {
      repaint(getWindow());
      const board = getBoard()?.webContents;
      if (board && !board.isDestroyed() && board.isCrashed()) board.reload();
    }, settleMs);
  });
  app.on("render-process-gone", (_e, contents, { reason, exitCode }) => {
    if (reason === "clean-exit") return;
    log({ process: "renderer", reason, exitCode, origin: originOf(contents?.getURL?.()) });
  });
}

module.exports = { crashLogger, repaint, watchProcesses };
