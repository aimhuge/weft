// Shared stand-ins for the updater's tests (updater.test.ts, updater-quiet.test.ts).
import { EventEmitter } from "node:events";
import { vi } from "vitest";
import { createUpdater } from "./updater.cjs";

export function feed(version: string, notes = "### Added\n- things") {
  return {
    currentRelease: version,
    releases: [{ version, updateTo: { version, notes, url: `https://example.test/Weft-${version}-arm64.zip` } }],
    page: `https://example.test/releases/tag/v${version}`,
  };
}

// Squirrel stand-in: records the feed it was given and lets a test fire its events.
export function fakeSquirrel() {
  const emitter = new EventEmitter() as EventEmitter & Record<string, ReturnType<typeof vi.fn>>;
  emitter.setFeedURL = vi.fn();
  emitter.checkForUpdates = vi.fn();
  emitter.quitAndInstall = vi.fn();
  return emitter;
}

export function make(over: Record<string, unknown> = {}) {
  const squirrel = fakeSquirrel();
  const calls = { tell: vi.fn(), notify: vi.fn(), openExternal: vi.fn(), onBeforeInstall: vi.fn(), onChange: vi.fn() };
  // The zip's download and the proxy that hands it to Squirrel, stood in for so a test never touches the network.
  const downloadZip = vi.fn((_url: string, opts: { onProgress: (p: { received: number; total: number }) => void }) => {
    opts.onProgress({ received: 512, total: 1024 });
    return Promise.resolve({ path: "/tmp/weft-test-update.zip", bytes: 1024 });
  });
  const proxy = vi.fn(() => ({
    listen: () => Promise.resolve({ url: "http://127.0.0.1:1234", headers: { Authorization: "Basic dGVzdA==" } }),
    close: vi.fn(),
  }));
  const updater = createUpdater({
    currentVersion: "0.3.0",
    packaged: true,
    autoUpdater: squirrel,
    fetchJson: () => Promise.resolve(feed("0.4.0")),
    downloadZip,
    proxy,
    log: { ...console, warn: () => {} },
    ...calls,
    ...over,
  });
  return { updater, squirrel, downloadZip, proxy, ...calls };
}
