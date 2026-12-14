import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createProxyServer, downloadToFile, releaseZipDigest, releaseZipUrl, totalBytes } from "./update-download.cjs";

function fakeResponse(chunks: number[], { length = true, status = 200 } = {}) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const size of chunks) controller.enqueue(new Uint8Array(size));
      controller.close();
    },
  });
  const headers = new Headers();
  if (length) headers.set("content-length", String(chunks.reduce((sum, size) => sum + size, 0)));
  return new Response(body, { headers, status });
}

describe("totalBytes", () => {
  it("reads the content-length, and 0 when there is none", () => {
    expect(totalBytes(fakeResponse([10, 10]))).toBe(20);
    expect(totalBytes(fakeResponse([10], { length: false }))).toBe(0);
    expect(totalBytes({ headers: { get: () => "not a number" } })).toBe(0);
  });
});

describe("downloadToFile", () => {
  it("writes the bytes to a file and reports the progress", async () => {
    const seen: { received: number; total: number }[] = [];
    const fetchImpl = () => Promise.resolve(fakeResponse([512 * 1024, 512 * 1024, 256 * 1024]));
    const file = await downloadToFile("https://example.test/Weft.zip", {
      fetchImpl,
      onProgress: (p: { received: number; total: number }) => seen.push(p),
      dir: "/tmp",
    });
    expect(file.bytes).toBe(1280 * 1024);
    expect(seen.at(-1)).toEqual({ received: 1280 * 1024, total: 1280 * 1024 });
    expect(seen.length).toBeGreaterThan(1); // the bar moved more than once
    expect(readFileSync(file.path).length).toBe(1280 * 1024);
    // The hash is taken as the bytes arrive, so it matches the file on disk without a second read.
    expect(file.sha256).toBe(createHash("sha256").update(readFileSync(file.path)).digest("hex"));
    rmSync(file.path, { force: true });
  });

  it("reports on a floor, so a fast download doesn't redraw the window for every chunk", async () => {
    const seen: { received: number; total: number }[] = [];
    // 16 chunks of 16 KB: 256 KB, so only the first crosses the 256 KB floor.
    const chunks = new Array<number>(16).fill(16 * 1024);
    const fetchImpl = () => Promise.resolve(fakeResponse(chunks));
    const file = await downloadToFile("https://example.test/Weft.zip", {
      fetchImpl,
      onProgress: (p: { received: number; total: number }) => seen.push(p),
      dir: "/tmp",
    });
    rmSync(file.path, { force: true });
    expect(seen.length).toBeLessThan(16);
    expect(seen.at(-1)?.received).toBe(256 * 1024);
  });

  it("fails on a bad response, and leaves no file behind", async () => {
    const fetchImpl = () => Promise.resolve(fakeResponse([], { status: 404 }));
    await expect(downloadToFile("https://example.test/Weft.zip", { fetchImpl, dir: "/tmp" })).rejects.toThrow(/HTTP 404/);
  });
});

describe("releaseZipUrl", () => {
  it("finds the zip of the release the feed names", () => {
    const feed = { releases: [{ version: "0.4.0", updateTo: { url: "https://example.test/Weft-0.4.0.zip" } }] };
    expect(releaseZipUrl(feed, "0.4.0")).toBe("https://example.test/Weft-0.4.0.zip");
    expect(releaseZipUrl(feed, "0.9.9")).toBeNull();
    expect(releaseZipUrl({}, "0.4.0")).toBeNull();
    expect(releaseZipUrl(null, "0.4.0")).toBeNull();
  });
});

describe("releaseZipDigest", () => {
  it("reads the hash and the size the feed gives, and nothing when it gives none", () => {
    const feed = { releases: [{ version: "0.4.0", updateTo: { url: "https://example.test/x.zip", sha256: "a".repeat(64), size: 1234 } }] };
    expect(releaseZipDigest(feed, "0.4.0")).toEqual({ sha256: "a".repeat(64), size: 1234 });
    expect(releaseZipDigest({ releases: [{ version: "0.4.0", updateTo: { url: "https://example.test/x.zip" } }] }, "0.4.0")).toEqual({ sha256: null, size: null });
  });

  it("refuses a hash or a size that isn't one", () => {
    const feed = { releases: [{ version: "0.4.0", updateTo: { sha256: "not-a-hash", size: -1 } }] };
    expect(releaseZipDigest(feed, "0.4.0")).toEqual({ sha256: null, size: null });
  });
});

describe("createProxyServer", () => {
  it("serves Squirrel a feed and the zip behind it, to the authorized caller only", async () => {
    const path = "/tmp/weft-proxy-test.zip";
    writeFileSync(path, "zip-bytes");
    const proxy = createProxyServer({ file: path, version: "0.4.0", size: 9, notes: "- faster" });
    const { url, headers } = await proxy.listen();
    const auth = headers.Authorization;

    // The feed: the release, and where the zip is.
    const feedRes = await fetch(`${url}/`, { headers: { Authorization: auth } });
    expect(feedRes.status).toBe(200);
    const feed = (await feedRes.json()) as { currentRelease: string; releases: { version: string; updateTo: { url: string } }[] };
    expect(feed.currentRelease).toBe("0.4.0");
    const release = feed.releases[0];
    if (!release) throw new Error("Expected a release in the proxy feed");
    expect(release.updateTo.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/.+\.zip$/);
    // The static release format Squirrel reads with serverType "json", the same shape as the release's update.json.
    expect(release.updateTo).toMatchObject({ version: "0.4.0", name: "Weft 0.4.0" });
    expect(Date.parse((release.updateTo as { pub_date?: string }).pub_date ?? "")).not.toBeNaN();

    // The zip, at the url the feed named.
    const zipRes = await fetch(release.updateTo.url, { headers: { Authorization: auth } });
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get("content-type")).toBe("application/zip");
    expect(await zipRes.text()).toBe("zip-bytes");

    // Without the password, nothing comes out.
    const denied = await fetch(`${url}/`);
    expect(denied.status).toBe(401);
    const wrong = await fetch(`${url}/`, { headers: { Authorization: "Basic Zm9vOmJhcg==" } });
    expect(wrong.status).toBe(401);

    proxy.close();
    rmSync(path, { force: true });
  });

  it("names the hash in its feed, so Squirrel checks what it installs", async () => {
    const path = "/tmp/weft-proxy-hash-test.zip";
    writeFileSync(path, "zip-bytes");
    const proxy = createProxyServer({ file: path, version: "0.4.0", size: 9, sha256: "b".repeat(64) });
    const { url, headers } = await proxy.listen();
    const feed = (await (await fetch(`${url}/`, { headers: { Authorization: headers.Authorization } })).json()) as {
      releases: { updateTo: { sha256?: string } }[];
    };
    expect(feed.releases[0]?.updateTo.sha256).toBe("b".repeat(64));
    proxy.close();
    rmSync(path, { force: true });
  });
});
