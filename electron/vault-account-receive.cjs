// Only account-authorized grants are returned by this RPC. Teammate sends go through explicit Accept.
// Reconcile from the server after every upkeep so a grant issued before a quit can still be adopted.
async function receiveAccountGrants({ accountClient, device, sodium, sharedForRepo, adoptRepo }) {
  if (!device.id || !device.privateKey || !adoptRepo || !sharedForRepo) return [];
  const { data, error } = await accountClient.supabase.rpc("my_account_device_grants", { p_device_id: device.id });
  if (error || !data?.length) return [];
  await sodium.ready();
  const opened = [];
  for (const row of data) {
    try {
      const shared = sharedForRepo(row.repo);
      if (shared && (shared.vaultId !== row.vault_id || shared.serverVersion >= Number(row.server_version) && shared.keyVersion === Number(row.key_version))) continue;
      const keyVersion = Number(row.key_version);
      const key = sodium.unwrapKey(row.wrapped_key, device);
      await adoptRepo(row.repo, { key, keyVersion, wrappedKey: row.wrapped_key }, { orgId: row.org_id, vaultId: row.vault_id, repo: row.repo, keyVersion });
      opened.push(row.repo);
    } catch {
      // A stale box, failed pull or interrupted disk write is retried independently of other vaults.
    }
  }
  return opened;
}

module.exports = { receiveAccountGrants };
