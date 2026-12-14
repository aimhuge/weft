// The update's own download, with a byte count the window can draw as a progress bar.
//
// Electron's built-in autoUpdater (Squirrel.Mac) says only that a download started and that it finished: it emits no
// progress events, so a bar drawn from it would sit at zero and then jump to full. So Weft downloads the release zip
// itself, streaming the response body so every chunk updates the count, and hands the finished file to Squirrel over
// a localhost proxy: Squirrel fetches the feed and the zip from 127.0.0.1, so the bytes travel exactly once and
// Squirrel still does the installing. This is the shape electron-updater's MacUpdater uses, and it is why Weft doesn't
// use electron-updater on macOS: that would need a different feed (latest-mac.yml) and a different release pipeline.
//
// The zip is served as Squirrel's own feed, so the proxy answers "/" with { currentRelease, releases[] } whose
// updateTo.url points at the proxy's own zip path, and answers that path with the file's bytes.
//
// Windows keeps electron-updater (updater-win.cjs), which reports progress itself, so it isn't routed through here.
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

// How often the bar moves, at most: a chunk per few KB would redraw the window hundreds of times a second.
const MIN_BYTES_BETWEEN_UPDATES = 256 * 1024;

// The zip's size in bytes, when the server says it: the bar needs it to show a percentage.
/**
 * @param {{ headers: { get(name: string): string | null } }} res The response to ask for its content-length.
 * @returns {number} The size in bytes, or 0 when the server didn't say one.
 */
function totalBytes(res) {
  const header = res.headers.get("content-length");
  const size = Number(header);
  return Number.isFinite(size) && size > 0 ? size : 0;
}

// Downloads `url` to a file, calling `onProgress({ received, total })` as the bytes arrive.
// Returns { path, bytes, sha256 } — the file sits in the OS's temp folder, for the proxy to serve to Squirrel.
/**
 * @typedef {object} DownloadOptions
 * @property {(progress: { received: number, total: number }) => void} [onProgress] Called as the bytes arrive.
 * @property {typeof fetch} [fetchImpl] The fetch to use.
 * @property {string} [dir] The folder to write the zip to.
 * @property {AbortSignal} [signal] Aborts the download.
 */

/**
 * @param {string} url The zip's url.
 * @param {DownloadOptions} [options]
 * @returns {Promise<{ path: string, bytes: number, sha256: string }>}
 */
async function downloadToFile(url, { onProgress = () => {}, fetchImpl = fetch, dir = os.tmpdir(), signal } = {}) {
  const res = await fetchImpl(url, { cache: "no-store", signal });
  if (!res.ok) throw new Error(`update download: HTTP ${res.status}`);
  const total = totalBytes(res);
  const target = path.join(dir, `weft-update-${crypto.randomBytes(6).toString("hex")}.zip`);
  const out = fs.createWriteStream(target);
  const hash = crypto.createHash("sha256"); // hashed as it arrives, so the zip is never read twice
  let received = 0;
  let lastReported = 0;

  try {
    const reader = res.body?.getReader?.();
    if (!reader) throw new Error("update download: the response has no body");
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.length) continue;
      received += value.length;
      hash.update(value);
      await new Promise((resolve, reject) => out.write(value, (err) => (err ? reject(err) : resolve())));
      // Report on a floor, so a fast download doesn't redraw the window for every chunk.
      if (received - lastReported >= MIN_BYTES_BETWEEN_UPDATES) {
        lastReported = received;
        onProgress({ received, total });
      }
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
  } catch (err) {
    out.destroy();
    fs.rmSync(target, { force: true });
    throw err;
  }

  onProgress({ received, total });
  return { path: target, bytes: received, sha256: hash.digest("hex") };
}

// The release zip's URL in a Squirrel feed: releases[].updateTo.url, for the release the feed names.
function releaseZipUrl(feed, version) {
  const entry = (feed?.releases || []).find((r) => r?.version === version);
  const url = entry?.updateTo?.url;
  return typeof url === "string" && url ? url : null;
}

// The hash and the size the feed gives for a release's zip, when it gives them. updater.cjs checks the downloaded
// file against both before Squirrel sees it; the proxy passes the hash on in its feed too.
function releaseZipDigest(feed, version) {
  const entry = (feed?.releases || []).find((r) => r?.version === version);
  const updateTo = entry?.updateTo || {};
  const sha256 = typeof updateTo.sha256 === "string" ? updateTo.sha256 : null;
  const size = Number(updateTo.size);
  return {
    sha256: sha256 && /^[0-9a-f]{64}$/i.test(sha256) ? sha256 : null,
    size: Number.isFinite(size) && size > 0 ? size : null,
  };
}

// A localhost server that serves the downloaded zip to Squirrel, as a Squirrel feed.
//
// Squirrel asks for the feed at "/", then downloads the zip from the url the feed names. Both go through this server,
// over 127.0.0.1, with a password in the Authorization header: the port is a guess for anyone on the Mac, and the
// zip is the app itself, so it is worth one check. Squirrel is told the header to send with setFeedURL.
//
// The server answers only its own two paths, and only from 127.0.0.1.

/**
 * @typedef {object} ProxyOptions
 * @property {string} file The zip to serve.
 * @property {string} version The release's version.
 * @property {number} size The zip's size in bytes.
 * @property {string} [notes] The release's notes, for the feed.
 * @property {string | null} [sha256] The zip's hash, when the release feed gave one.
 */

/**
 * @param {ProxyOptions} options
 */
function createProxyServer({ file, version, size, notes = "", sha256 = null }) {
  const pass = crypto.randomBytes(32).toString("base64").replace(/\//g, "_").replace(/\+/g, "-");
  const authInfo = Buffer.from(`autoupdater:${pass}`, "ascii").toString("base64");
  const filePath = `/${crypto.randomBytes(32).toString("hex")}.zip`;
  let server = null;

  function url() {
    const address = server?.address();
    if (!address || typeof address === "string") return null;
    return `http://127.0.0.1:${address.port}`;
  }

  function authorized(req) {
    const header = req.headers.authorization || "";
    if (!header.startsWith("Basic ")) return false;
    const decoded = Buffer.from(header.slice(6), "base64").toString("ascii");
    const [username, password] = decoded.split(":");
    return username === "autoupdater" && password === pass;
  }

  const handler = (req, res) => {
    const requestUrl = req.url || "/";
    if (!authorized(req)) {
      res.writeHead(401, { "Content-Type": "text/plain" });
      res.end("Unauthorized");
      return;
    }
    if (requestUrl === "/") {
      // Squirrel's feed: the release it wants, and where to get it. The hash and the size go along when the
      // release feed gave them, so Squirrel still verifies the bytes it installs.
      // The same static format as the release's update.json, which Squirrel reads with serverType "json".
      /** @type {{ version: string, name: string, pub_date: string, url: string, notes: string, sha256?: string }} */
      const updateTo = { version, name: `Weft ${version}`, pub_date: new Date().toISOString(), url: `${url()}${filePath}`, notes };
      if (sha256) updateTo.sha256 = sha256;
      const body = Buffer.from(
        JSON.stringify({
          currentRelease: version,
          releases: [{ version, updateTo }],
        }),
      );
      res.writeHead(200, { "Content-Type": "application/json", "Content-Length": body.length, "Cache-Control": "no-cache" });
      res.end(body);
      return;
    }
    if (requestUrl !== filePath) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
      return;
    }
    const stream = fs.createReadStream(file);
    stream.on("error", () => {
      res.writeHead(500, { "Content-Type": "text/plain" });
      res.end("Cannot read the update");
    });
    res.writeHead(200, { "Content-Type": "application/zip", "Content-Length": size });
    stream.pipe(res);
  };

  return {
    // Starts listening, and answers with the header Squirrel must send to be let in.
    async listen() {
      server = http.createServer(handler);
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          server.removeListener("error", reject);
          resolve();
        });
      });
      return { url: url(), headers: { "Cache-Control": "no-cache", Authorization: `Basic ${authInfo}` } };
    },
    close() {
      server?.close();
      server = null;
    },
  };
}

module.exports = {
  downloadToFile,
  releaseZipUrl,
  releaseZipDigest,
  totalBytes,
  createProxyServer,
  MIN_BYTES_BETWEEN_UPDATES,
};
