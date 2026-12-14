// The updater checks the downloaded zip against the release feed before Squirrel sees it (updater.cjs checkDigest).
import { describe, expect, it, vi } from "vitest";
import { feed, make } from "./updater.fixtures";

// A feed whose release names the zip's size and hash.
function feedWith(updateTo: Record<string, unknown>) {
  const f = feed("0.4.0");
  return { ...f, releases: [{ version: "0.4.0", updateTo: { ...f.releases[0]?.updateTo, ...updateTo } }] };
}

describe("the downloaded zip's checks", () => {
  it("refuses a zip that doesn't match the feed's checksum, before Squirrel sees it", async () => {
    const withHash = feedWith({ sha256: "c".repeat(64), size: 1024 });
    const downloadZip = vi.fn(() => Promise.resolve({ path: "/tmp/x.zip", bytes: 1024, sha256: "d".repeat(64) }));
    const { updater, squirrel } = make({ fetchJson: () => Promise.resolve(withHash), downloadZip });
    await updater.check();
    expect(squirrel.setFeedURL).not.toHaveBeenCalled();
    expect(updater.state()).toMatchObject({ phase: "available", error: "the download doesn't match the release's checksum" });
  });

  it("refuses a zip of the wrong size", async () => {
    const withSize = feedWith({ size: 2048 });
    const { updater, squirrel } = make({ fetchJson: () => Promise.resolve(withSize) });
    await updater.check();
    expect(squirrel.setFeedURL).not.toHaveBeenCalled();
    expect(updater.state()).toMatchObject({ phase: "available", error: "the download was 1024 bytes, not the release's 2048" });
  });

  it("hands Squirrel a zip whose checksum matches", async () => {
    const withHash = feedWith({ sha256: "C".repeat(64), size: 1024 });
    const downloadZip = vi.fn(() => Promise.resolve({ path: "/tmp/x.zip", bytes: 1024, sha256: "c".repeat(64) }));
    const { updater, squirrel } = make({ fetchJson: () => Promise.resolve(withHash), downloadZip });
    await updater.check();
    expect(squirrel.setFeedURL).toHaveBeenCalled();
    expect(updater.state()).toMatchObject({ phase: "downloading" });
  });
});
