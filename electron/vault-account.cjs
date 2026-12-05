// Your own Macs get your vaults by themselves (docs/architecture/teams-vault.md, "Your own Macs"). Two paths, both run
// by the team upkeep after each overview, in main:
//
//   iCloud Keychain   ensureKey makes the account key once (a 256-bit private key in iCloud Keychain via electron/account-key.cjs,
//                     its X25519 public half in account_keys). sealHeld seals every vault this Mac holds to that public key
//                     (vault_account_grants; only after matching it to this Keychain). adoptAll, on a Mac that finds the
//                     private key in its iCloud Keychain, opens each with one Touch ID, seals it to itself and adopts it.
//   email             a Mac without the private key asks for a confirmation email (requestConfirm, weft.zip's lib/mac-confirm.ts);
//                     sealConfirmed, on any holder of the same account, seals every vault it holds to confirmed Macs.
//
// The vault keys and the private key live in memory here for the length of a call. The server sees public keys and sealed boxes.
const { wrapForDevice, cryptoReady } = require("./vault-grant.cjs");

const TEAMS_URL = "https://weft.zip";
// Accounts whose Touch ID for adoptAll was cancelled this launch: not asked again until Weft restarts.
const declined = new Set();
const pendingRegistrations = new Map();
const checkingKeys = new Map();
const openingVaults = new Map();

function once(map, id, work) {
  if (!map.has(id)) map.set(id, work().finally(() => map.delete(id)));
  return map.get(id);
}

/** @typedef {{ keychain: "ready" | "unavailable" | "elsewhere" | "signed-out", confirm?: { state: "none" | "sent" | "confirmed" | "ready", sentTo?: string | null, holder?: string | null } }} AccountStatus */

/**
 * @param {{ accountClient: any, device: { id?: string, publicKey: string }, sodium: any, keychain: ReturnType<typeof import("./account-key.cjs").createKeychain>,
 *   prompt: (reason: string) => Promise<boolean>, readServerVault: (vaultId: string) => Promise<{ key: string, keyVersion: number, label: string }>,
 *   adoptRepo?: (repo: string, grant: { key: string, keyVersion: number, wrappedKey: string }, shared: { orgId: string, vaultId: string, repo: string, keyVersion: number }) => Promise<unknown>,
 *   notifyUser?: (n: { title: string, body: string }) => void, onChange?: (folder: string) => void,
 *   token?: () => string | null, fetch?: typeof fetch, baseUrl?: string }} deps
 */
function createAccountVaults({ accountClient, device, sodium, keychain, readServerVault, adoptRepo, notifyUser = () => {}, onChange = () => {}, token = () => null, fetch: fetchImpl = globalThis.fetch, baseUrl = TEAMS_URL }) {
  const db = () => accountClient?.supabase;
  const userId = () => accountClient?.getClaims?.()?.sub ?? null;

  async function serverKey(uid) {
    const { data, error } = await db().from("account_keys").select("public_key").eq("user_id", uid).maybeSingle();
    if (error) throw new Error("Could not read the Weft account key.");
    return data?.public_key ?? null;
  }

  async function ensureKey() {
    const uid = userId();
    if (!db() || !uid) return { keychain: "signed-out" };
    return once(checkingKeys, uid, async () => {
      if (!(await keychain.available())) return { keychain: "unavailable" };
      let published = await serverKey(uid);
      if (!published) {
        // The helper creates both halves and only returns the public one. Keep the candidate on an
        // uncertain network result, and never delete a synchronized item when two Macs race.
        const candidate = pendingRegistrations.get(uid) ?? await keychain.create(uid);
        pendingRegistrations.set(uid, candidate);
        const { error } = await db().from("account_keys").insert({ user_id: uid, public_key: candidate, created_by_device: device.id ?? null });
        if (error && error.code !== "23505") throw new Error("Could not register the Weft account key.");
        published = await serverKey(uid);
      }
      if (!published) return { keychain: "unavailable" };
      pendingRegistrations.delete(uid);
      if (userId() !== uid || !(await keychain.has(uid, published))) return { keychain: "elsewhere" };
      return { keychain: "ready", publicKey: published };
    });
  }

  // The helper has no import command. Item metadata in its access group attests to the public
  // half it generated. Never let a database row alone choose a recipient for a vault key.
  async function sealHeld(publicKey) {
    await cryptoReady(sodium);
    const { data } = await db().rpc("account_vault_gaps");
    let sealed = 0;
    for (const gap of Array.isArray(data) ? data : []) {
      try {
        if (gap.public_key !== publicKey || !publicKey) continue;
        const vault = await readServerVault(gap.vault_id);
        if (Number(vault.keyVersion) !== Number(gap.key_version)) continue;
        const wrapped = sodium.wrapKey(vault.key, gap.public_key);
        const { error } = await db().rpc("grant_account_vault", { p_vault_id: gap.vault_id, p_wrapped_key: wrapped, p_key_version: Number(gap.key_version), p_from_device: device.id });
        if (!error) sealed += 1;
      } catch {
        // Not on this Mac: another of the user's Macs seals it.
      }
    }
    return sealed;
  }

  // A Mac whose iCloud Keychain has the seed opens every vault sealed to it: one Touch ID for all of them.
  async function adoptAll(publicKey) {
    const uid = userId();
    if (declined.has(uid) || !device.id || !adoptRepo) return [];
    const { data } = await db().rpc("account_vaults_for", { p_device_id: device.id });
    const rows = (Array.isArray(data) ? data : []).filter((r) => r.repo);
    if (!rows.length) return [];
    const unlocked = await keychain.get(uid, publicKey);
    if (unlocked.declined) declined.add(uid);
    if (!unlocked.privateKey || userId() !== uid) return [];
    await cryptoReady(sodium);
    const account = { publicKey, privateKey: unlocked.privateKey };
    const opened = [];
    for (const r of rows) {
      try {
        const key = sodium.unwrapKey(r.wrapped_key, account);
        const wrappedKey = sodium.wrapKey(key, device.publicKey);
        const { error } = await db().rpc("self_grant_vault_device", { p_vault_id: r.vault_id, p_device_id: device.id, p_wrapped_key: wrappedKey, p_key_version: Number(r.key_version), p_via: "icloud-keychain", p_public_key: device.publicKey });
        if (error) continue;
        await adoptRepo(r.repo, { key, keyVersion: Number(r.key_version), wrappedKey }, { orgId: r.org_id, vaultId: r.vault_id, repo: r.repo, keyVersion: Number(r.key_version) });
        opened.push(r.repo);
      } catch {
        // A box that doesn't open (a key from before a rotation) waits for a holder to seal the current one.
      }
    }
    if (opened.length) {
      notifyUser({ title: "🔐 Your vaults are on this Mac", body: `${opened.join(", ")} opened from your iCloud Keychain.` });
      onChange("");
    }
    return opened;
  }

  // Email path, holder side: every vault this Mac holds, sealed to the user's Macs confirmed by email. No Touch ID:
  // the confirmation was the decision, and the server checks the Mac's key is still the one the email named.
  async function sealConfirmed() {
    await cryptoReady(sodium);
    const { data } = await db().rpc("confirmed_device_gaps");
    let sealed = 0;
    for (const gap of Array.isArray(data) ? data : []) {
      try {
        const vault = await readServerVault(gap.vault_id);
        if (Number(vault.keyVersion) !== Number(gap.key_version)) continue;
        const { wrappedKey } = wrapForDevice({ vault, granterDevice: device, newDevice: { id: gap.device_id, publicKey: gap.public_key } });
        const { error } = await db().rpc("grant_confirmed_vault_device", { p_vault_id: gap.vault_id, p_device_id: gap.device_id, p_public_key: gap.public_key, p_wrapped_key: wrappedKey, p_key_version: Number(gap.key_version), p_from_device: device.id });
        if (!error) sealed += 1;
      } catch {
        // Not on this Mac.
      }
    }
    return sealed;
  }

  async function confirmStatus(onlyMissingAccountWrap = false) {
    if (!device.id) return onlyMissingAccountWrap ? undefined : { state: "none" };
    const { data } = await db().rpc("my_mac_confirmation", { p_device_id: device.id });
    const row = Array.isArray(data) ? data[0] : data;
    if (onlyMissingAccountWrap && !row?.needs_email) return undefined;
    return { state: row?.state ?? "none", sentTo: row?.sent_to ?? null, holder: row?.holder ?? null };
  }

  async function describeKeychain(keychain) {
    if (keychain === "signed-out") return { keychain };
    const ready = keychain === "ready";
    const confirm = await confirmStatus(ready).catch(() => ready ? undefined : { state: "none" });
    return { keychain, ...(confirm && { confirm }) };
  }

  /** @returns {Promise<AccountStatus>} */
  async function status() {
    const key = await ensureKey().catch(() => ({ keychain: "unavailable" }));
    return describeKeychain(key.keychain);
  }

  return {
    ensureKey,
    sealHeld,
    adoptAll,
    sealConfirmed,
    confirmStatus,
    status,

    /** The email path, new-Mac side: weft.zip emails the account's address a Confirm link naming this Mac. */
    async requestConfirm() {
      const bearer = token();
      if (!bearer || !device.id) throw new Error("Sign in to your Weft account first.");
      const res = await fetchImpl(`${baseUrl}/api/devices/confirm`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bearer}` }, body: JSON.stringify({ deviceId: device.id }) });
      const json = await res.json().catch(() => ({}));
      if (res.ok || json.error === "wait") return { sentTo: json.sentTo ?? null };
      throw new Error(json.error === "no-email" ? "Your Weft account has no email address to confirm with." : `weft.zip couldn't send the email (${json.error ?? res.status}).`);
    },

    /** Everything after an overview, each step on its own so one failing doesn't stop the rest. */
    async upkeep() {
      if (!db() || !userId()) return { keychain: "signed-out" };
      const key = await ensureKey().catch(() => ({ keychain: "unavailable", publicKey: null }));
      if (key.keychain === "ready") {
        await sealHeld(key.publicKey).catch(() => 0);
        await once(openingVaults, userId(), () => adoptAll(key.publicKey)).catch(() => []);
      }
      await sealConfirmed().catch(() => 0);
      return describeKeychain(key.keychain);
    },
  };
}

module.exports = { createAccountVaults, TEAMS_URL, declined };
