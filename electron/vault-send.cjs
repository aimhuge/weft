// Sending a vault to another Mac (docs/architecture/teams-vault.md, "Sending a vault to another Mac"): the Mac that
// holds the key lists the Macs it can reach, seals the key to the ones picked after one Touch ID, and the other Mac
// only accepts. The server has no request row to wait on; supabase/migrations/20261205091554_vault_send_device.sql.
//
// The fingerprints the picker shows are worked out here, in main, from the public keys the server serves, and the
// send seals to those same keys read again here (never to a key the board hands in). send_vault_device refuses when
// the device's key on the server has changed since, so what the user compared is what got the vault.
const { fingerprint, formatFingerprint } = require("./device-fingerprint.cjs");
const { wrapForDevice, cryptoReady } = require("./vault-grant.cjs");

/** @typedef {import("../lib/vault-shared").VaultSendTarget} VaultSendTarget */

/**
 * The Macs a vault can go to, as the server lists them, without this Mac and without a key that has no fingerprint.
 *
 * @param {{ db: any, orgId: string, vaultId?: string | null, selfId?: string }} deps
 * @returns {Promise<(VaultSendTarget & { publicKey: string })[]>}
 */
async function listTargets({ db, orgId, vaultId = null, selfId }) {
  const { data, error } = await db.rpc("vault_send_targets", { p_org_id: orgId, p_vault_id: vaultId });
  if (error) throw new Error(`Couldn't list your Macs: ${error.message}`);
  const out = [];
  for (const row of Array.isArray(data) ? data : []) {
    if (!row?.device_id || row.device_id === selfId) continue;
    let print;
    try {
      print = formatFingerprint(fingerprint(row.public_key));
    } catch {
      continue;
    }
    out.push({ id: row.device_id, name: row.device_name || "A Mac", person: row.person || "", mine: Boolean(row.mine), fingerprint: print, lastSeenAt: row.last_seen_at ?? null, publicKey: row.public_key });
  }
  return out;
}

// "the Mac mini", "the Mac mini and Ana's MacBook": the Touch ID prompt's destinations.
function namesText(targets) {
  const names = targets.map((t) => (t.mine ? t.name : `${t.person}'s ${t.name}`));
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * @param {{ readServerVault: (vaultId: string) => Promise<{ key: string, keyVersion: number, label: string }>,
 *   device: { id?: string, publicKey: string }, sodium?: any, prompt: (reason: string) => Promise<boolean> }} deps
 */
function createSend({ readServerVault, device, sodium, prompt }) {
  return {
    /**
     * The picker's list: name, whose, fingerprint. No public key leaves main.
     * @param {{ orgId: string, vaultId?: string | null, accountClient: any }} opts
     * @returns {Promise<VaultSendTarget[]>}
     */
    async sendTargets({ orgId, vaultId = null, accountClient }) {
      const list = await listTargets({ db: accountClient.supabase, orgId, vaultId, selfId: device.id });
      return list.map(({ publicKey: _key, ...t }) => t);
    },

    /**
     * Seal the vault key to each picked Mac: one Touch ID naming them all, then one send each. A Mac that fails
     * (removed, its key changed, offline) doesn't stop the rest; the answer says which.
     *
     * @param {{ vaultId: string, orgId: string, deviceIds: string[], accountClient: any }} opts
     * @returns {Promise<{ denied: true } | { sent: string[], failed: { name: string, error: string }[] }>}
     */
    async sendTo({ vaultId, orgId, deviceIds, accountClient }) {
      const wanted = new Set(deviceIds);
      const db = accountClient.supabase;
      const picked = (await listTargets({ db, orgId, vaultId, selfId: device.id })).filter((t) => wanted.has(t.id));
      if (!picked.length) return { sent: [], failed: [] };
      const vault = await readServerVault(vaultId);
      if (!(await prompt(`send every key in ${vault.label} to ${namesText(picked)}`))) return { denied: true };
      await cryptoReady(sodium);
      const sent = [];
      const failed = [];
      for (const t of picked) {
        try {
          const { wrappedKey, keyVersion } = wrapForDevice({ vault, granterDevice: device, newDevice: { id: t.id, publicKey: t.publicKey } });
          const { error } = await db.rpc("send_vault_device", { p_vault_id: vaultId, p_device_id: t.id, p_public_key: t.publicKey, p_wrapped_key: wrappedKey, p_key_version: keyVersion, p_from_device: device.id });
          if (error) throw new Error(error.message);
          sent.push(t.name);
        } catch (err) {
          failed.push({ name: t.name, error: /** @type {Error} */ (err)?.message ?? String(err) });
        }
      }
      return { sent, failed };
    },
  };
}

module.exports = { createSend, listTargets, namesText };
