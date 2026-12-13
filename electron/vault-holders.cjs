// Who has a vault (docs/architecture/teams-vault.md, "Who has it"): the computers holding a sealed copy of its key, read
// from public.vault_holders (supabase/migrations/20261213120435_vault_holders.sql). Names, people, times and states:
// no key, no wrapped key, no public key leaves the server's answer for the board.

const STATES = new Set(["has", "sent", "asked", "removed"]);

/**
 * @param {{ db: any, vaultId: string }} deps
 * @returns {Promise<import("../lib/vault-holders").VaultHolder[]>}
 */
async function listHolders({ db, vaultId }) {
  if (!db || !vaultId) return [];
  const { data, error } = await db.rpc("vault_holders", { p_vault_id: vaultId });
  if (error) throw new Error(`Couldn't read who has this vault: ${error.message}`);
  const out = [];
  for (const row of Array.isArray(data) ? data : []) {
    if (!row?.device_id || !STATES.has(row.state)) continue;
    out.push({
      id: String(row.device_id),
      name: row.device_name || "A computer",
      platform: row.platform ?? null,
      person: row.person || "",
      mine: Boolean(row.mine),
      state: row.state,
      at: row.at ?? null,
      grantedBy: row.granted_by ?? null,
    });
  }
  return out;
}

module.exports = { listHolders };
