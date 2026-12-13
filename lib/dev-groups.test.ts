import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetGroup, leftovers, ledgerFile, parseEtime, parsePs, readLedger, reapLeftovers, recordGroup, REAP_GRACE_MS, type PsRow } from "./dev-groups";

let dir: string;
let file: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "weft-dev-groups-"));
  file = path.join(dir, "dev-groups.json");
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const NOW = 1_000_000_000;

describe("ledgerFile", () => {
  it("sits in the data folder given, else WEFT_DATA", () => {
    expect(ledgerFile("/d")).toBe("/d/dev-groups.json");
    expect(ledgerFile()).toBe(path.join(process.env.WEFT_DATA as string, "dev-groups.json"));
  });

  it("falls back to ~/.weft without WEFT_DATA", () => {
    vi.stubEnv("WEFT_DATA", "");
    expect(ledgerFile()).toBe(path.join(os.homedir(), ".weft", "dev-groups.json"));
    vi.unstubAllEnvs();
  });
});

describe("the ledger file", () => {
  it("records, replaces and forgets groups, removing the file once empty", () => {
    recordGroup(file, { pgid: 10, startedAt: 1, command: "pnpm dev" });
    recordGroup(file, { pgid: 11, startedAt: 2, command: "bin/dev" });
    recordGroup(file, { pgid: 10, startedAt: 3, command: "pnpm dev" });
    expect(readLedger(file)).toEqual([
      { pgid: 11, startedAt: 2, command: "bin/dev" },
      { pgid: 10, startedAt: 3, command: "pnpm dev" },
    ]);
    forgetGroup(file, 99);
    forgetGroup(file, 11);
    expect(readLedger(file).map((g) => g.pgid)).toEqual([10]);
    forgetGroup(file, 10);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("reads a missing, broken or odd file as empty, and drops entries that could signal everything", () => {
    expect(readLedger(file)).toEqual([]);
    fs.writeFileSync(file, "{not json");
    expect(readLedger(file)).toEqual([]);
    fs.writeFileSync(file, JSON.stringify({ groups: "nope" }));
    expect(readLedger(file)).toEqual([]);
    fs.writeFileSync(file, JSON.stringify({ groups: [{ pgid: 0 }, { pgid: 1 }, { pgid: -5 }, { pgid: "7" }, null, { pgid: 7, startedAt: 1, command: "x" }] }));
    expect(readLedger(file)).toEqual([{ pgid: 7, startedAt: 1, command: "x" }]);
  });

  it("never throws when the folder can't be written", () => {
    fs.writeFileSync(path.join(dir, "a-file"), "");
    const blocked = path.join(dir, "a-file", "dev-groups.json");
    expect(() => recordGroup(blocked, { pgid: 5, startedAt: 1, command: "x" })).not.toThrow();
  });
});

describe("parsing ps", () => {
  it("reads every etime shape", () => {
    expect(parseEtime("05")).toBe(5);
    expect(parseEtime("01:05")).toBe(65);
    expect(parseEtime("02:01:05")).toBe(7265);
    expect(parseEtime("3-02:01:05")).toBe(3 * 86_400 + 7265);
    expect(parseEtime("")).toBe(0);
  });

  it("splits rows and skips blank or short lines", () => {
    expect(parsePs("  12   12  01:00\n\n 13 12 00:05\n 14\n")).toEqual([
      { pid: 12, pgid: 12, elapsed: 60 },
      { pid: 13, pgid: 12, elapsed: 5 },
    ]);
  });
});

describe("leftovers", () => {
  const group = { pgid: 50, startedAt: NOW - 60_000, command: "pnpm dev" };

  it("skips a group with nothing left in it", () => {
    expect(leftovers([group], [{ pid: 51, pgid: 9, elapsed: 1 }], NOW)).toEqual([]);
  });

  it("takes a group whose leader is gone but whose members live on", () => {
    expect(leftovers([group], [{ pid: 51, pgid: 50, elapsed: 59 }], NOW)).toEqual([group]);
  });

  it("takes a group whose leader started when we spawned it", () => {
    expect(leftovers([group], [{ pid: 50, pgid: 50, elapsed: 61 }], NOW)).toEqual([group]);
  });

  it("leaves a group whose leader pid now belongs to a newer process", () => {
    expect(leftovers([group], [{ pid: 50, pgid: 50, elapsed: 5 }], NOW)).toEqual([]);
  });
});

describe("reapLeftovers", () => {
  const rows: PsRow[] = [
    { pid: 51, pgid: 50, elapsed: 59 }, // leaderless group of ours
    { pid: 61, pgid: 60, elapsed: 30 }, // group of a live Weft server
    { pid: 700, pgid: 700, elapsed: 600 }, // that server
  ];
  const ledger = () => {
    recordGroup(file, { pgid: 50, startedAt: NOW - 60_000, command: "pnpm dev", owner: 1234567 });
    recordGroup(file, { pgid: 60, startedAt: NOW - 30_000, command: "bin/dev", owner: 700 });
    recordGroup(file, { pgid: 80, startedAt: NOW - 30_000, command: "gone" });
  };

  it("ends what a dead Weft left, SIGKILLs it after the grace, and keeps a live server's groups", () => {
    ledger();
    const kill = vi.fn();
    const later = vi.fn();
    const reaped = reapLeftovers(file, { list: () => rows, kill, now: () => NOW, later });
    expect(reaped.map((g) => g.pgid)).toEqual([50]);
    expect(kill).toHaveBeenCalledWith(-50, "SIGTERM");
    expect(later).toHaveBeenCalledWith(expect.any(Function), REAP_GRACE_MS);
    (later.mock.calls[0]?.[0] as () => void)();
    expect(kill).toHaveBeenCalledWith(-50, "SIGKILL");
    expect(kill).toHaveBeenCalledTimes(2);
    expect(readLedger(file).map((g) => g.pgid)).toEqual([60]);
  });

  it("swallows a group that ended before the signal reached it", () => {
    ledger();
    const kill = vi.fn(() => {
      throw new Error("ESRCH");
    });
    expect(reapLeftovers(file, { list: () => rows, kill, now: () => NOW, later: (fn) => fn() })).toHaveLength(1);
  });

  it("does nothing without a ledger, and keeps the ledger when ps fails", () => {
    const list = vi.fn(() => rows);
    expect(reapLeftovers(file, { list })).toEqual([]);
    expect(list).not.toHaveBeenCalled();
    ledger();
    expect(reapLeftovers(file, { list: () => { throw new Error("no ps"); } })).toEqual([]);
    expect(readLedger(file)).toHaveLength(3);
  });

  it("schedules no SIGKILL when nothing was left, and empties the ledger", () => {
    recordGroup(file, { pgid: 80, startedAt: NOW, command: "gone" });
    const later = vi.fn();
    expect(reapLeftovers(file, { list: () => [], later })).toEqual([]);
    expect(later).not.toHaveBeenCalled();
    expect(fs.existsSync(file)).toBe(false);
  });

  it("SIGKILLs on a real timer by default", () => {
    vi.useFakeTimers();
    try {
      ledger();
      const kill = vi.fn();
      reapLeftovers(file, { list: () => rows, kill, now: () => NOW });
      expect(kill).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(REAP_GRACE_MS);
      expect(kill).toHaveBeenLastCalledWith(-50, "SIGKILL");
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses the real ps by default", () => {
    recordGroup(file, { pgid: 2_000_000_000, startedAt: Date.now(), command: "none" });
    expect(reapLeftovers(file)).toEqual([]);
  });

  it("is a no-op on Windows", () => {
    ledger();
    const platform = Object.getOwnPropertyDescriptor(process, "platform") as PropertyDescriptor;
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      expect(reapLeftovers(file, { list: () => rows })).toEqual([]);
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
  });
});
