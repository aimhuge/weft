// The ledger side of lib/devserver.ts (lib/dev-groups.ts): every server's process group is noted, and a leader that
// exits takes what it left with it. Same fakes as lib/devserver.test.ts: nothing really starts or gets signalled.
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ledgerFile, readLedger } from "./dev-groups";

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kill = vi.fn();
  constructor(public pid: number) {
    super();
  }
}

const children: FakeChild[] = [];
const spawn = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn }));
vi.mock("./secret-run", () => ({ devSecrets: () => Promise.resolve({}) }));
vi.mock("./env", () => ({ cliEnv: () => ({ PATH: "/bin" }) }));
vi.mock("./store", () => ({ getCard: () => undefined }));
vi.mock("./explore", () => ({ recordExplore: () => Promise.resolve() }));

const dev = await import("./devserver");
const kill = vi.spyOn(process, "kill").mockImplementation(() => true);

let nextPid = 5000;
beforeEach(() => {
  spawn.mockReset().mockImplementation(() => {
    const child = new FakeChild(++nextPid);
    children.push(child);
    return child;
  });
  kill.mockClear();
});
afterEach(() => {
  dev.stopDev("a");
  children.length = 0;
});

const last = () => children[children.length - 1]!;

describe("the dev server ledger", () => {
  it("notes each server's process group in the ledger, and ends what an exited leader left behind", async () => {
    await dev.startDev("a", "npm run dev", "/app");
    const child = last();
    expect(readLedger(ledgerFile())).toContainEqual(expect.objectContaining({ pgid: child.pid, command: "npm run dev", owner: process.pid }));
    child.emit("exit", 0);
    expect(kill).toHaveBeenCalledWith(-child.pid, "SIGTERM");
    // Still alive as far as the signal knows: kept, so the next Weft reaps it if it lingers.
    expect(readLedger(ledgerFile()).map((g) => g.pgid)).toContain(child.pid);
  });

  it("has no group to note or end for a child that never got a pid", async () => {
    spawn.mockImplementationOnce(() => {
      const child = new FakeChild(undefined as unknown as number);
      children.push(child);
      return child;
    });
    await dev.startDev("a", "npm run dev", "/app");
    last().emit("exit", 1);
    expect(kill).not.toHaveBeenCalled();
  });

  it("forgets a group once nothing is left in it", async () => {
    await dev.startDev("a", "npm run dev", "/app");
    const child = last();
    kill.mockImplementationOnce(() => {
      throw new Error("ESRCH");
    });
    child.emit("exit", 0);
    expect(readLedger(ledgerFile()).map((g) => g.pgid)).not.toContain(child.pid);
  });
});
