// The receiving side of Send to… (docs/architecture/teams-vault.md, "Sending a vault to another Mac"): another Mac
// sealed a vault to this one, so this Mac says so once a launch (a native notification) and the board's 🔐 line reads
// "m5air shared aimhuge/weft with this Mac · Accept". Realtime on vault_grants (RLS gives a Mac's owner only their own
// devices' grants) makes it show up without waiting for the next focus.
const { sharedBlock } = require("./vault-shared-meta.cjs");

/** @typedef {import("../lib/vault-shared").VaultJoin} VaultJoin */

/**
 * The vaults sent to this Mac that it hasn't opened yet and hasn't told the user about this launch. `told` is updated.
 *
 * @param {{ joins: Map<string, VaultJoin>, told: Set<string>, opened: (repo: string) => boolean }} deps
 * @returns {VaultJoin[]}
 */
function newIncoming({ joins, told, opened }) {
  const fresh = [];
  for (const join of joins.values()) {
    if (join.state !== "granted" || !join.from || told.has(join.vaultId) || opened(join.repo)) continue;
    told.add(join.vaultId);
    fresh.push(join);
  }
  return fresh;
}

// The notification's words.
function incomingNotice(fresh) {
  if (!fresh.length) return null;
  const first = fresh[0];
  const who = first.from?.device || first.from?.person || "Another Mac";
  const body = fresh.length === 1 ? `${who} shared ${first.repo} with this Mac. Open 🔐 to accept.` : `${fresh.length} vaults were shared with this Mac. Open 🔐 to accept them.`;
  return { title: "🔐 A vault was sent to this Mac", body };
}

/**
 * Tells the user about vaults sent here, from the overview's team lookup and from Realtime.
 *
 * @param {{ dir: string, accountClient?: any, notifyUser: (n: { title: string, body: string }) => void, onChange: (folder: string) => void,
 *   lookup: () => Promise<{ joins: Map<string, VaultJoin> }> }} deps
 */
function createIncoming({ dir, accountClient, notifyUser, onChange, lookup }) {
  const told = new Set();
  const opened = (repo) => Boolean(sharedBlock({ dir, id: `github:${String(repo).toLowerCase()}` }));
  let channel = null;
  let retry = null;
  const check = (team) => {
    const notice = incomingNotice(newIncoming({ joins: team.joins, told, opened }));
    if (notice) notifyUser(notice);
    return Boolean(notice);
  };
  return {
    check,
    // Subscribes once: a new grant on one of the user's Macs reloads the board's vaults and, for this Mac, notifies.
    watch() {
      const db = accountClient?.supabase;
      if (channel || !db?.channel || accountClient.signedIn?.() === false) return;
      channel = db.channel("vault-grants-incoming");
      channel.on("postgres_changes", { event: "INSERT", schema: "public", table: "vault_grants" }, () => {
        void lookup().then(check).catch(() => null).finally(() => onChange(""));
      });
      // A holder can already be online when the link is confirmed. A new Mac can likewise be
      // waiting when another holder publishes the account box. Both need upkeep without a focus.
      channel.on("postgres_changes", { event: "UPDATE", schema: "public", table: "device_confirmations" }, () => onChange(""));
      channel.on("postgres_changes", { event: "INSERT", schema: "public", table: "vault_account_grants" }, () => onChange(""));
      channel.subscribe();
      // iCloud Keychain sync has no database event. Also recovers a missed Realtime event after sleep.
      retry = setInterval(() => onChange(""), 5 * 60 * 1000);
      retry.unref?.();
    },
    close() {
      clearInterval(retry);
      if (channel) accountClient?.supabase?.removeChannel?.(channel);
      channel = null;
    },
  };
}

module.exports = { newIncoming, incomingNotice, createIncoming };
