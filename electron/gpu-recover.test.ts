import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { crashLogger, repaint, watchProcesses } from "./gpu-recover.cjs";

// A stand-in for a WebContentsView: remembers every setBounds and repaint.
function fakeView({ crashed = false, destroyed = false } = {}) {
  let bounds = { x: 0, y: 0, width: 400, height: 300 };
  const webContents = {
    isDestroyed: () => destroyed,
    isCrashed: () => crashed,
    invalidate: vi.fn(),
    reload: vi.fn(),
  };
  return {
    webContents,
    getBounds: () => bounds,
    setBounds: vi.fn((next: typeof bounds) => void (bounds = next)),
  };
}

function setup(board = fakeView(), pane = fakeView()) {
  const app = new EventEmitter();
  const win = { isDestroyed: () => false, contentView: { children: [board, pane] } };
  const log = vi.fn();
  watchProcesses({ app, getWindow: () => win, getBoard: () => board, log, settleMs: 0 });
  return { app, board, pane, log };
}

const wait = () => new Promise((r) => setTimeout(r, 5));

describe("gpu recover", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs a GPU crash, then re-lays out and repaints every view", async () => {
    const { app, board, pane, log } = setup();
    app.emit("child-process-gone", {}, { type: "GPU", reason: "crashed", exitCode: 5 });
    expect(log).toHaveBeenCalledWith({ process: "GPU", reason: "crashed", exitCode: 5, name: undefined });
    await wait();
    for (const view of [board, pane]) {
      expect(view.setBounds).toHaveBeenCalledTimes(2);
      expect(view.getBounds()).toEqual({ x: 0, y: 0, width: 400, height: 300 });
      expect(view.webContents.invalidate).toHaveBeenCalled();
    }
    expect(board.webContents.reload).not.toHaveBeenCalled();
  });

  it("reloads a board whose renderer died with the GPU", async () => {
    const { app, board } = setup(fakeView({ crashed: true }));
    app.emit("child-process-gone", {}, { type: "GPU", reason: "killed", exitCode: 9 });
    await wait();
    expect(board.webContents.reload).toHaveBeenCalled();
  });

  it("only logs other processes and a clean GPU exit", async () => {
    const { app, board, log } = setup();
    app.emit("child-process-gone", {}, { type: "Utility", reason: "crashed", exitCode: 1, name: "Audio" });
    app.emit("child-process-gone", {}, { type: "GPU", reason: "clean-exit", exitCode: 0 });
    await wait();
    expect(log).toHaveBeenCalledTimes(2);
    expect(board.setBounds).not.toHaveBeenCalled();
  });

  it("logs a dead renderer by origin only, and skips a clean exit", () => {
    const { app, log } = setup();
    app.emit("render-process-gone", {}, { getURL: () => "https://www.youtube.com/results?search_query=x" }, { reason: "oom", exitCode: 1 });
    app.emit("render-process-gone", {}, { getURL: () => "not a url" }, { reason: "crashed", exitCode: 2 });
    app.emit("render-process-gone", {}, {}, { reason: "clean-exit", exitCode: 0 });
    expect(log.mock.calls).toEqual([
      [{ process: "renderer", reason: "oom", exitCode: 1, origin: "https://www.youtube.com" }],
      [{ process: "renderer", reason: "crashed", exitCode: 2, origin: undefined }],
    ]);
  });

  it("repaint skips a closed window and destroyed views", () => {
    expect(() => repaint(undefined)).not.toThrow();
    expect(() => repaint({ isDestroyed: () => true })).not.toThrow();
    const gone = fakeView({ destroyed: true });
    repaint({ contentView: { children: [gone, { getBounds: () => ({ width: 1 }), setBounds: vi.fn() }] } });
    expect(gone.webContents.invalidate).not.toHaveBeenCalled();
  });

  it("does nothing more for a destroyed board", async () => {
    const board = fakeView({ crashed: true, destroyed: true });
    const { app } = setup(board);
    app.emit("child-process-gone", {}, { type: "GPU", reason: "crashed", exitCode: 1 });
    await wait();
    expect(board.webContents.reload).not.toHaveBeenCalled();
  });

  it("appends one JSON line per crash and never throws", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gpu-recover-"));
    const log = crashLogger(path.join(dir, "logs"), () => new Date("2026-12-19T03:13:00Z"));
    log({ process: "GPU", reason: "crashed" });
    log({ process: "renderer", reason: "oom" });
    const lines = fs.readFileSync(path.join(dir, "logs", "crashes.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as unknown);
    expect(lines).toEqual([
      { at: "2026-12-19T03:13:00.000Z", process: "GPU", reason: "crashed" },
      { at: "2026-12-19T03:13:00.000Z", process: "renderer", reason: "oom" },
    ]);
    fs.writeFileSync(path.join(dir, "file"), "");
    expect(() => crashLogger(path.join(dir, "file", "sub"))({ process: "GPU" })).not.toThrow();
  });
});
