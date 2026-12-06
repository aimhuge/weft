// The <weft-env> block reads the card's dev server to name its address (lib/turn-env.ts). That reader
// must stay cheap: lib/devserver.ts starts processes, so importing it drags the CLI's environment and
// the whole runner graph in with it. When the reader reached that graph, every API route that imports
// lib/turn-env.ts loaded the runner too, and app/api/cards/worker-route.test.ts failed on a store mock
// that had no DATA_DIR — the route asked for a module the test never mocked.
//
// So: the reader takes the registry from lib/devserver-runs.ts, and this test keeps it that way.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");

/** The files a module reaches through its imports, relative to the repo root. */
function reachable(from: string): Set<string> {
  const seen = new Set<string>();
  const queue = [from];
  while (queue.length) {
    const rel = queue.shift()!;
    if (seen.has(rel)) continue;
    seen.add(rel);
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    const src = fs.readFileSync(abs, "utf8");
    for (const m of src.matchAll(/(?:from|import|await import)\s*\(?\s*"(\.[^"]+)"|(?:from|import|await import)\s*\(?\s*"(@\/lib\/[^"]+)"/g)) {
      const spec = m[1] ?? m[2];
      if (!spec) continue;
      const base = spec.startsWith("@/lib/") ? spec.slice(2) : path.normalize(path.join(path.dirname(rel), spec));
      for (const cand of [base + ".ts", base + ".tsx", path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
        if (fs.existsSync(path.join(ROOT, cand)) && !seen.has(cand)) queue.push(cand);
      }
    }
  }
  return seen;
}

describe("the <weft-env> block's dev-server reader", () => {
  it("reaches the registry without reaching the dev server that starts processes", () => {
    const files = reachable("lib/turn-env.ts");
    expect([...files]).toContain("lib/devserver-runs.ts");
    expect([...files]).not.toContain("lib/devserver.ts");
  });

  it("doesn't drag the runner graph in with it", () => {
    // lib/env.ts (the CLI's environment) reaches the runner, and lib/runner-state.ts reaches
    // lib/attachments.ts, which reads DATA_DIR from the store at load.
    const files = reachable("lib/turn-env.ts");
    for (const heavy of ["lib/env.ts", "lib/runner-state.ts", "lib/attachments.ts"]) {
      expect([...files]).not.toContain(heavy);
    }
  });

  it("still reads the same registry the dev server writes to", () => {
    // One registry, two modules: a server started by lib/devserver.ts is the object lib/turn-env.ts reads.
    const devserver = fs.readFileSync(path.join(ROOT, "lib/devserver.ts"), "utf8");
    const runs = fs.readFileSync(path.join(ROOT, "lib/devserver-runs.ts"), "utf8");
    expect(devserver).toContain('from "./devserver-runs"');
    expect(runs).toContain('globalSingleton("__weftDevServers"');
  });
});
