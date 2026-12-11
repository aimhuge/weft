// Writes a release's update.json, the feed electron/updater.cjs reads from the latest GitHub release, and
// its notes (that version's CHANGELOG.md section), for .github/workflows/release.yml:
//   node scripts/release-feed.mjs <version> [outDir]      (default outDir: dist)
// The feed is Squirrel.Mac's static JSON format; `page` and `download` are extras Squirrel ignores, for
// the unsigned fallback that sends you to the release page.
//
// The zip's sha256 and size go in the feed when the zip is there (--zip <path>), because Squirrel checks both
// when the feed names them: the app hands the downloaded zip to Squirrel over a localhost proxy
// (electron/update-download.cjs), so the hash is what proves the bytes Squirrel installs are the bytes that
// were published. Without the zip the feed is written without them, and Squirrel trusts the file it fetched.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const REPO = "https://github.com/aimhuge/weft";

export const assetName = (version, ext, arch = "arm64") => `Weft-${version}-${arch}.${ext}`;

// The body of `## [version]` in a Keep a Changelog file, without its heading; null when it's missing.
export function changelogSection(text, version) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start < 0) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## ") || /^\[[^\]]+\]: /.test(line));
  return rest.slice(0, end < 0 ? undefined : end).join("\n").trim();
}

/**
 * Squirrel's static JSON feed for a release.
 * @param {string} version The release's version, e.g. "0.4.0".
 * @param {string} notes The release's notes, from its CHANGELOG.md section.
 * @param {Date} [date] The release's date, for the feed's pub_date.
 * @param {{ sha256: string, size: number } | null} [zip] The zip's hash and size, when it has been published.
 */
export function feedFor(version, notes, date = new Date(), zip = null) {
  const base = `${REPO}/releases/download/v${version}`;
  const updateTo = {
    version,
    name: `Weft ${version}`,
    pub_date: date.toISOString(),
    notes,
    url: `${base}/${assetName(version, "zip")}`,
    // Squirrel verifies the archive when the feed includes its digest.
    ...(zip && { sha256: zip.sha256, size: zip.size }),
  };
  return {
    currentRelease: version,
    releases: [{ version, updateTo }],
    page: `${REPO}/releases/tag/v${version}`,
    download: `${base}/${assetName(version, "dmg")}`,
  };
}

// The zip's sha256 and size, for the feed's `updateTo`. Squirrel verifies both when the feed names them.
/**
 * @param {string} path The zip's path on disk.
 * @returns {{ sha256: string, size: number }}
 */
export function zipDigest(path) {
  const bytes = fs.statSync(path).size;
  const hash = crypto.createHash("sha256").update(fs.readFileSync(path)).digest("hex");
  return { sha256: hash, size: bytes };
}

function main() {
  const args = process.argv.slice(2);
  const zipIndex = args.indexOf("--zip");
  const zipPath = zipIndex >= 0 ? args[zipIndex + 1] : null;
  const positional = args.filter((a, i) => a !== "--zip" && i !== zipIndex + 1);
  const [version, outDir = "dist"] = positional;
  if (!version) {
    console.error("usage: node scripts/release-feed.mjs <version> [outDir] [--zip <path>]");
    process.exit(1);
  }
  const root = path.resolve(import.meta.dirname, "..");
  const notes = changelogSection(fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8"), version);
  if (notes == null) {
    console.error(`release-feed: CHANGELOG.md has no "## [${version}]" section. Add one before tagging.`);
    process.exit(1);
  }
  let zip = null;
  if (zipPath) {
    const resolved = path.resolve(root, zipPath);
    if (!fs.existsSync(resolved)) {
      console.error(`release-feed: no zip at ${zipPath}`);
      process.exit(1);
    }
    zip = zipDigest(resolved);
  }
  const out = path.resolve(root, outDir);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "update.json"), `${JSON.stringify(feedFor(version, notes, new Date(), zip), null, 2)}\n`);
  fs.writeFileSync(path.join(out, "release-notes.md"), `${notes}\n`);
  console.log(`Wrote ${path.relative(root, out)}/update.json and release-notes.md for ${version}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) main();
