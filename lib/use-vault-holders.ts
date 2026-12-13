"use client";

import { useCallback, useEffect, useState } from "react";
import type { VaultHolder } from "./vault-holders";
import type { VaultBridge } from "./vault-view";

// Who has a shared vault (lib/vault-holders.ts), read from Electron main when the vault id is known. holders is null
// while it loads, when the shell is too old to ask, or when the read failed (offline): the callers then show nothing
// rather than a wrong count. reload reads it again, after a Send to… say.
export function useVaultHolders(bridge: VaultBridge | null, vaultId: string | null | undefined) {
  const [holders, setHolders] = useState<VaultHolder[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!bridge?.holders || !vaultId) return;
    let live = true;
    bridge.holders(vaultId).then(
      (found) => live && setHolders(found),
      () => live && setHolders(null),
    );
    return () => {
      live = false;
    };
  }, [bridge, vaultId, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { holders: bridge?.holders && vaultId ? holders : null, reload };
}
