// The account key's iCloud Keychain helper, from main (docs/architecture/teams-vault.md, "Your own Macs"). The helper
// is native/keychain (a tiny signed Swift app, WeftKeychain.app): Electron's safeStorage items stay on one Mac, and only a
// binary carrying Weft's keychain-access-groups entitlement can write a synchronizable item iCloud Keychain syncs.
//
// The feature check is `available()`: the helper is there and its probe reaches the keychain group. A dev build, an
// unsigned build or a build without the provisioning profile answers no (-34018), and Weft uses the email path.
// The private key passes through here as base64 in memory only: never a file, a log, an IPC payload or a thread.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const BINARY = "WeftKeychain.app/Contents/MacOS/weft-keychain";
// The probe's answer per helper, once a launch: the shared API is made fresh on each call, the probe shouldn't be.
const probes = new Map();

// Where the helper is: inside the packaged app's Resources, or the one `pnpm keychain:build` makes in the repo.
function helperPath({ resourcesPath = process.resourcesPath, repo = path.join(__dirname, "..") } = {}) {
  const candidates = [resourcesPath && path.join(resourcesPath, "keychain", BINARY), path.join(repo, "native/keychain/build", BINARY)];
  return candidates.find((p) => p && fs.existsSync(p)) ?? null;
}

/**
 * One helper call: the JSON line it prints, or { error }.
 * @param {{ file: string, args: string[], run?: typeof execFile }} opts
 * @returns {Promise<Record<string, any>>}
 */
function call({ file, args, run = execFile }) {
  return new Promise((resolve) => {
    run(file, args, { timeout: args[0] === "get" ? 120000 : 15000 }, (err, stdout) => {
      try {
        const result = JSON.parse(String(stdout).trim());
        resolve(err ? { error: result?.error ?? "The keychain helper failed." } : result);
      } catch {
        resolve({ error: "The keychain helper returned no valid response." });
      }
    });
  });
}

/**
 * @param {{ file?: string | null, run?: typeof execFile, platform?: string }} [deps]
 */
function createKeychain({ file = helperPath(), run = execFile, platform = process.platform } = {}) {
  const go = (args) => (file ? call({ file, args, run }) : Promise.resolve({ error: "no keychain helper in this build" }));
  return {
    /** Whether this build can keep the account key in iCloud Keychain. Asked once a launch. */
    async available() {
      if (platform !== "darwin" || !file) return false;
      if (!probes.has(file)) probes.set(file, go(["probe"]).then((r) => r.ok === true && r.version === 2));
      return probes.get(file);
    },
    async create(account) {
      const result = await go(["create", account]);
      if (!result.publicKey) throw new Error(result.error ?? "Account key creation failed.");
      return result.publicKey;
    },
    async has(account, publicKey) {
      const result = await go(["has", account, publicKey]);
      if (typeof result.present !== "boolean") throw new Error(result.error ?? "Account key lookup failed.");
      return result.present;
    },
    async get(account, publicKey) {
      const result = await go(["get", account, publicKey]);
      if (result.missing || result.declined) return result;
      if (!result.privateKey) throw new Error(result.error ?? "The account key could not be unlocked.");
      return { privateKey: result.privateKey };
    },
  };
}

module.exports = { createKeychain, helperPath, call, BINARY, probes };
