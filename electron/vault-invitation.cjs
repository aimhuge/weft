// The inviter selected the vaults before inviting this teammate. The database pins recipient
// devices and checks both members' access again on write. The recipient uses the usual Accept.
async function sealInvitations({ accountClient, device, sodium, readServerVault }) {
  const db = accountClient?.supabase;
  if (!db || !device.id || !readServerVault) return 0;
  const { data, error } = await db.rpc("invitation_vault_gaps", { p_from_device: device.id });
  if (error || !data?.length) return 0;
  await sodium.ready();
  let sent = 0;
  for (const row of data) {
    try {
      const vault = await readServerVault(row.vault_id);
      if (vault.keyVersion !== Number(row.key_version)) continue;
      const result = await db.rpc("fulfill_invitation_vault", {
        p_delivery_id: row.delivery_id, p_from_device: device.id, p_key_version: vault.keyVersion,
        p_public_key: row.public_key, p_wrapped_key: sodium.wrapKey(vault.key, row.public_key),
      });
      if (result.data === true && !result.error) sent += 1;
    } catch {
      // A failed grant remains eligible on the next upkeep.
    }
  }
  return sent;
}

module.exports = { sealInvitations };
