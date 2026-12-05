"use client";

import { useState } from "react";
import type { TeamClientActions, TeamInvite, TeamInviteVault, TeamRole } from "@/lib/team-types";

export function pendingForEmail(pending: TeamInvite[] | undefined, email: string) {
  const address = email.trim().toLowerCase();
  return pending?.find((i) => i.email.toLowerCase() === address);
}

// Re-entering a pending recipient restores their scope. Edits apply to the displayed options only.
export function useInviteVaults(vaults: TeamInviteVault[] | undefined, actions: TeamClientActions, pending: TeamInvite | undefined) {
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const selected = vaults?.filter(({ id }) => choices[id] ?? pending?.vaultIds?.includes(id) ?? true).map((v) => v.id);

  async function invite(email: string, role: TeamRole) {
    const result = await (selected ? actions.invite(email, role, selected) : actions.invite(email, role));
    if (result.ok) setChoices({});
    return result;
  }

  function choose(id: string, checked: boolean) {
    setChoices((old) => ({ ...old, [id]: checked }));
  }

  const picker = vaults?.length ? (
    <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
      <legend className="mb-1 font-medium">Include project vaults</legend>
      <p className="basis-full text-[12px]">Teammates receive selected vaults once they have access to those projects.</p>
      {vaults.map(({ id, repo }) => (
        <label key={id} className="flex min-w-0 items-center gap-1.5">
          <input type="checkbox" checked={selected?.includes(id) ?? false} onChange={(event) => choose(id, event.target.checked)} />
          <span className="break-all">{repo}</span>
        </label>
      ))}
    </fieldset>
  ) : null;
  return { invite, picker };
}
