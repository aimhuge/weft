import { expect, it, vi } from "vitest";
import * as sodium from "./vault-crypto.cjs";
import { sealInvitations } from "./vault-invitation.cjs";

it("seals only eligible invitation work, to the pinned recipient key, at the current version", async () => {
  await sodium.ready();
  const recipient = sodium.newKeypair();
  const key = sodium.newVaultKey();
  const row = { delivery_id: "offer", vault_id: "v1", device_id: "target", public_key: recipient.publicKey, key_version: 2 };
  type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: null }>;
  const rpc = vi.fn<Rpc>((name) => Promise.resolve({
    data: name === "invitation_vault_gaps" ? [ { ...row, key_version: 1 }, { ...row, vault_id: "missing" }, row ] : true,
    error: null,
  }));
  const readServerVault = (id: string) => {
    if (id !== "v1") return Promise.reject(new Error("Not held"));
    return Promise.resolve({ key, keyVersion: 2 });
  };
  const deps = { accountClient: { supabase: { rpc } }, device: { id: "holder" }, sodium, readServerVault };
  expect(await sealInvitations(deps)).toBe(1);
  expect(rpc).toHaveBeenCalledTimes(2);
  const [name, args] = rpc.mock.calls[1]!;
  expect(name).toBe("fulfill_invitation_vault");
  expect(args).toMatchObject({ p_delivery_id: "offer", p_from_device: "holder", p_key_version: 2, p_public_key: recipient.publicKey });
  expect(sodium.unwrapKey(String(args.p_wrapped_key), recipient)).toBe(key);
  expect(JSON.stringify(rpc.mock.calls)).not.toContain(key);
});

it("leaves refused or offline invitations uncounted", async () => {
  const rpc = vi.fn(() => Promise.resolve({ data: null, error: { message: "offline" } }));
  const readServerVault = vi.fn();
  expect(await sealInvitations({ accountClient: { supabase: { rpc } }, device: { id: "h" }, sodium, readServerVault })).toBe(0);
  expect(readServerVault).not.toHaveBeenCalled();
});
