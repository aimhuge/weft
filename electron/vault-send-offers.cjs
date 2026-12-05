// The sender's nudge for Send to… (docs/architecture/teams-vault.md, "Sending a vault to another Mac"): the Mac that
// holds a shared vault notices a Mac that could get it and doesn't have it yet, and says so once:
//
//   a teammate's Mac   "Ana joined Weft on MacBook" · "They work on aimhuge/weft. Send them its secrets? …"
//
// Own Macs use the account key or email flow. The nudge uses the remaining eligible vault_send_targets, so the
// nudge never names a Mac the send would refuse. Each Mac is told about once per vault, kept in send-offered.json, and
// only while it's been seen lately: a Mac nobody has opened in a month isn't news. The drawer's line reads "Mac mini
// can get it · Send to…" from the same list (sendable). Metadata only: names, ids, a fingerprint. No key.
const fs = require("node:fs");
const path = require("node:path");

// A Mac not seen for this long isn't offered: it was set aside, not just signed in to.
const RECENT_MS = 30 * 24 * 60 * 60 * 1000;

// The Macs already offered, by vault id.
function offeredStore(dir) {
  const file = path.join(dir, "send-offered.json");
  const read = () => {
    try {
      const all = JSON.parse(fs.readFileSync(file, "utf8"));
      return all && typeof all === "object" && !Array.isArray(all) ? all : {};
    } catch {
      return {};
    }
  };
  return {
    has: (vaultId, deviceId) => (read()[vaultId] ?? []).includes(deviceId),
    add(vaultId, deviceIds) {
      const all = read();
      all[vaultId] = [...new Set([...(all[vaultId] ?? []), ...deviceIds])];
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(all));
    },
  };
}

// A target is worth offering when it's been seen lately, or hasn't reported in yet (it just registered).
const recent = (t, now) => !t.lastSeenAt || now - Date.parse(t.lastSeenAt) < RECENT_MS;

/**
 * The notification for the Macs newly able to get one vault.
 * @param {{ label: string, fresh: { name: string, person: string, mine: boolean }[] }} deps
 */
function offerNotice({ label, fresh }) {
  if (!fresh.length) return null;
  const [first] = fresh;
  const more = fresh.length > 1 ? ` (and ${fresh.length - 1} more)` : "";
  return { title: `🔐 ${first.person} joined Weft on ${first.name}`, body: `They work on ${label}. Send them its secrets${more}? Open 🔐 → Send to…` };
}

/**
 * @param {{ dir: string, accountClient?: any, notifyUser: (n: { title: string, body: string }) => void, onChange: (folder: string) => void, now?: () => number }} deps
 */
function createSendOffers({ dir, accountClient, notifyUser, onChange, now = Date.now }) {
  const offered = offeredStore(dir);
  // The Macs each held vault can go to, by vault id, from the last check: the drawer's "can get it".
  const sendable = new Map();
  return {
    /** @param {string | undefined} vaultId */
    sendable: (vaultId) => (vaultId && sendable.get(vaultId)) || [],

    /**
     * For each shared vault on the board: who can newly get it, a notification for the ones not told yet, and a
     * reload when the drawer's list changed. One vault failing (offline, not a holder) doesn't stop the rest.
     *
     * @param {any} api the shared API (electron/vault-shared-api.cjs), for sendTargets
     * @param {{ label: string, folder: string, shared?: { vaultId: string, org: { id: string } } }[]} vaults
     */
    async check(api, vaults) {
      if (!accountClient || !api?.sendTargets) return;
      let changed = "";
      for (const v of vaults) {
        if (!v.shared) continue;
        try {
          const targets = (await api.sendTargets({ orgId: v.shared.org.id, vaultId: v.shared.vaultId, accountClient })).filter((t) => !t.mine && recent(t, now()));
          const names = targets.map((t) => t.name);
          if (names.join("\n") !== (sendable.get(v.shared.vaultId) ?? []).join("\n")) changed = v.folder;
          sendable.set(v.shared.vaultId, names);
          const fresh = targets.filter((t) => !offered.has(v.shared.vaultId, t.id));
          if (!fresh.length) continue;
          offered.add(v.shared.vaultId, fresh.map((t) => t.id));
          const notice = offerNotice({ label: v.label, fresh });
          if (notice) notifyUser(notice);
        } catch {
          // Not a holder of this vault's key, or offline: nothing to offer from here.
        }
      }
      if (changed) onChange(changed);
    },
  };
}

module.exports = { createSendOffers, offerNotice, offeredStore, RECENT_MS };
