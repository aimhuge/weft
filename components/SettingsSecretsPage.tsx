"use client";

// Settings → Secrets (docs/architecture/secrets.md, "The drawer and Settings → Secrets"): managing the 🔐 vaults, so
// the drawer can be for using them. A list of the board projects' vaults (./VaultList: project, repo, count, who it's
// shared with, who has it, blanks), and one vault open at a time (./VaultManage: sharing, who has it, env files, the
// event log). A project's Share Secrets…, the drawer's status line and a Settings search hit open their vault here
// (lib/secrets-settings.ts). Then who used the Keychain and the vault (./KeychainAccess). The import preview opens in
// place of the vault, as it does in the drawer.
import { useState } from "react";
import { secretsSettingsNote } from "@/lib/secrets-settings-view";
import { useOpenVault } from "@/lib/secrets-settings";
import { useBoardVaults } from "@/lib/use-board-vaults";
import { useVaultActions } from "@/lib/use-vault-actions";
import { projectName } from "@/lib/vault-list";
import Icon from "./Icon";
import KeychainAccess from "./KeychainAccess";
import { SettingsCard, SettingsSectionHeader } from "./SettingsLayout";
import { VaultImportFor } from "./VaultImportFor";
import { VaultList } from "./VaultList";
import { VaultManage } from "./VaultManage";

export default function SettingsSecretsPage() {
  const { bridge, overview, error, reload } = useBoardVaults();
  const [toast, setToast] = useState<string | null>(null);
  const notify = (err: unknown) => setToast(err instanceof Error ? err.message : String(err));
  const actions = useVaultActions(bridge, overview, reload, notify);
  const [openId, setOpen] = useOpenVault();
  const open = overview?.vaults.find((v) => v.id === openId) ?? null;
  const note = secretsSettingsNote(Boolean(bridge), overview, error);
  return (
    <>
      <SettingsCard>
        <SettingsSectionHeader
          title="Vaults"
          hint="Each project's secrets: who they're shared with, the computers that hold them, and the env files they come from. Use them from the 🔐 drawer."
        />
        {note ? <p className="mt-2 text-[12.5px] text-muted">{note}</p> : null}
        {toast ? (
          <p role="status" className="mt-2 text-[12.5px] text-muted">
            {toast}
          </p>
        ) : null}
        {open ? (
          <button type="button" onClick={() => setOpen(null)} className="mt-2 flex items-center gap-1 rounded-md px-1.5 py-1 text-[12px] text-muted hover:bg-sunken hover:text-ink">
            <Icon name="chevronLeft" size={12} />
            All vaults
            <span className="text-faint">· {projectName(open)}</span>
          </button>
        ) : overview?.vaults.length && !actions.importing ? (
          <div className="mt-2">
            <VaultList vaults={overview.vaults} bridge={bridge} onOpen={setOpen} />
          </div>
        ) : null}
      </SettingsCard>
      {actions.importing && overview ? (
        <SettingsCard>
          <VaultImportFor actions={actions} vaults={overview.vaults} locatable={Boolean(bridge?.locate)} />
        </SettingsCard>
      ) : open && overview ? (
        <VaultManage key={open.id} vault={open} bridge={bridge} orgs={overview.orgs ?? []} actions={actions} onChanged={() => void reload()} notify={notify} />
      ) : null}
      <SettingsCard>
        <KeychainAccess />
      </SettingsCard>
    </>
  );
}
