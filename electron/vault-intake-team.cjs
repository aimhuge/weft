// The project intake's look at the team's vault (electron/vault-intake.cjs, docs/architecture/secrets.md#project-intake):
// before it lists blanks to fetch from providers, it asks whether the workspace already holds them. A shared vault this
// Mac holds is pulled first, so a value a teammate set never shows as a blank. A shared vault this Mac isn't in yet
// (join state none, asked or granted) can't be read here, but its rows' names are metadata any member may read
// (vault_secrets' "read by member" policy), so the intake names those instead of sending the user to Slack or GitHub.
// Names and is_blank only: the select never asks for ciphertext.
const { teamVaults } = require("./vault-team.cjs");

/**
 * @param {{ id: string, store: any, accountClient?: any, publicKey: string | (() => string) }} deps
 * @returns {Promise<{ pulled?: true, join?: import("../lib/vault-shared").VaultJoin, held?: string[] }>}
 */
async function intakeTeam({ id, store, accountClient, publicKey }) {
  if (store?.isShared?.(id)) {
    // Offline, the shadow answers as it is.
    await store.pull(id).catch(() => null);
    return { pulled: true };
  }
  const repo = id.startsWith("github:") ? id.slice("github:".length) : "";
  const db = accountClient?.supabase;
  if (!repo || !db) return {};
  try {
    const { joins } = await teamVaults({ accountClient, publicKey });
    const join = joins.get(repo);
    if (!join) return {};
    const { data, error } = await db.from("vault_secrets").select("name, is_blank").eq("vault_id", join.vaultId).eq("environment", "development");
    if (error) return {};
    // A name the server has only as a blank row stays a blank here: nobody on the team has it either.
    const held = [...new Set((data ?? []).filter((r) => !r.is_blank).map((r) => String(r.name)))];
    return { join, held };
  } catch {
    return {};
  }
}

module.exports = { intakeTeam };
