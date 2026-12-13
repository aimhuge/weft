"use client";

// Settings → Secrets' list of vaults (docs/architecture/secrets.md, "The drawer and Settings → Secrets"): one compact
// row per project, so the page isn't every vault run together. A row opens that vault on its own (./VaultManage).
import { useVaultHolders } from "@/lib/use-vault-holders";
import { blanksCount, projectName, repoLine, secretsCount, sharingLine } from "@/lib/vault-list";
import type { VaultBridge, VaultSummary } from "@/lib/vault-view";
import Icon from "./Icon";

function VaultRow({ vault: v, bridge, onOpen }: { vault: VaultSummary; bridge: VaultBridge | null; onOpen: (id: string) => void }) {
  const { holders } = useVaultHolders(bridge, v.shared?.vaultId);
  const blanks = blanksCount(v);
  const repo = repoLine(v);
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(v.id)}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-sunken"
        title={v.folders.join("\n")}
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-1.5">
            <span className="truncate text-[13px] font-medium text-ink">{projectName(v)}</span>
            {repo ? <span className="truncate text-[11.5px] text-faint">{repo}</span> : null}
          </span>
          <span className={`block truncate text-[11.5px] ${v.shared ? "text-accent" : "text-muted"}`}>{sharingLine(v, holders)}</span>
        </span>
        <span className="shrink-0 text-right text-[11.5px] text-muted">
          {secretsCount(v)}
          {blanks ? (
            <span className="block text-warn" title={`${blanks} ${blanks === 1 ? "name has" : "names have"} no value yet`}>
              ⚠ {blanks} blank{blanks === 1 ? "" : "s"}
            </span>
          ) : null}
        </span>
        <Icon name="chevronRight" size={12} className="text-faint" />
      </button>
    </li>
  );
}

export function VaultList({ vaults, bridge, onOpen }: { vaults: VaultSummary[]; bridge: VaultBridge | null; onOpen: (id: string) => void }) {
  return (
    <ul className="-mx-1 flex flex-col divide-y divide-line" aria-label="Vaults">
      {vaults.map((v) => (
        <VaultRow key={v.id} vault={v} bridge={bridge} onOpen={onOpen} />
      ))}
    </ul>
  );
}
