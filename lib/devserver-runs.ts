// The registry of dev servers a card is running, and the shape of one run.
//
// It lives apart from lib/devserver.ts because that module starts processes: it imports the CLI's
// environment (lib/env.ts) and the secret runner (lib/secret-run.ts), which reach the whole runner
// graph. A reader that only wants to know "is a card's dev server up, and where does it answer?" —
// the <weft-env> block (lib/turn-env.ts) — shouldn't drag all of that in with it: an API route
// importing the reader would then load the runner and its store writes, and a test that mocks the
// store would fail on the first import it didn't ask for.
//
// The registry itself is the same one lib/devserver.ts has always used (a globalSingleton on
// __weftDevServers), so a server started by one module is the same object the other reads.
import type { ChildProcess } from "node:child_process";
import { globalSingleton } from "./global-singleton";

// The dev server a card's review tour points at: started from the card's folder, kept running
// while the user reviews, and probed so the board can say whether the app really answers.
export interface Run {
  child: ChildProcess;
  command: string;
  cwd: string;
  // Optional, the plan's url: probed to read the run's state (lib/devserver-list.ts).
  url?: string;
  // Set when the card had a name at start time; the drawer shows it.
  title?: string;
  startedAt: number;
  // How many times restartDev started it again; the drawer says "Restarted ×2".
  restarts?: number;
  log: string;
  exited: boolean;
  failed: boolean;
  // Stopped by the idle check (lib/dev-idle-loop.ts): kept in runs so the drawer offers Start, and any start brings it back.
  idleStopped?: true;
}

export const runs = globalSingleton("__weftDevServers", () => new Map<string, Run>());
