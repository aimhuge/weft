// What the shared vault's calls (electron/vault-shared-api.cjs) read from this Mac's vault files, moved out of
// electron/vault.cjs: the local vault behind a folder, a server vault id or a repo, and adopt (Accept / Open shared
// vault). Keys are read from the local file and handed straight on; nothing here writes one anywhere else.
const { readLocalVault, readVaultFile } = require("./vault-local.cjs");
const { sharedBlock } = require("./vault-shared-meta.cjs");

/**
 * @param {{ vaultDir: string, device: any, sodium: any, sync?: any, idOf: (folder: string) => Promise<{ id: string, label: string }>,
 *   storeReady: () => Promise<any>, onChange: (folder: string) => void }} deps
 */
function sharedDeps({ vaultDir, device, sodium, sync, idOf, storeReady, onChange }) {
  return {
    // A folder is what the drawer knows; the local id is what the file is named with.
    readVault: async (folder) => {
      const { id, label } = await idOf(folder);
      return readLocalVault({ dir: vaultDir, id, label, device, sodium });
    },
    // The local vault behind a server vault id (a pending grant or a send names only the server's).
    readServerVault: async (vaultId) => {
      const found = sync?.byVaultId?.(vaultId);
      if (!found) throw new Error("That vault isn't on this Mac.");
      return readLocalVault({ dir: vaultDir, id: found.id, device, sodium });
    },
    // The team's key becomes this Mac's for the vault. Accept runs in place in the drawer, so the board reloads after.
    adopt: async (folder, grant, shared) => {
      const { id, label } = await idOf(folder);
      const done = await (await storeReady()).adopt(id, label, grant, shared);
      onChange(folder);
      return done;
    },
    // The same by repo alone, for a vault this Mac opens from the account key with no folder in hand (electron/vault-account.cjs).
    sharedForRepo: (repo) => sharedBlock({ dir: vaultDir, id: `github:${repo.toLowerCase()}` }),
    adoptRepo: async (repo, grant, shared) => {
      const id = `github:${repo.toLowerCase()}`;
      const current = sync?.shared(id);
      if (current && current.vaultId !== shared.vaultId) throw new Error("This repo already uses another workspace's vault.");
      const store = await storeReady();
      const done = current ? await store.pull(id) : await store.adopt(id, repo, grant, shared);
      if (done?.offline) throw new Error("The encrypted vault rows will be fetched when this Mac reconnects.");
      if (current && current.keyVersion !== shared.keyVersion) sync.markShared(id, shared);
      onChange("");
      return done;
    },
    // A team-linked repo's vault on this Mac, found by the repo alone (the team page knows no folder).
    readRepoVault: async (repo) => {
      const id = `github:${repo}`;
      if (!readVaultFile({ dir: vaultDir, id })) return null;
      const vault = await readLocalVault({ dir: vaultDir, id, device, sodium });
      return { ...vault, shared: Boolean(sharedBlock({ dir: vaultDir, id })) };
    },
  };
}

module.exports = { sharedDeps };
