"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "./client";
import { vaultBridge, type VaultSummary } from "./vault-view";

// The board projects' vaults for the Settings search box (lib/settings-search-vaults.ts), read once the box is first
// used rather than every time Settings opens. Metadata only, the same overview the 🔐 drawer reads. Empty off the
// desktop app or when the read fails: the search then finds settings alone.
export function useSearchVaults(enabled: boolean): VaultSummary[] {
  const [vaults, setVaults] = useState<VaultSummary[]>([]);
  const asked = useRef(false);
  useEffect(() => {
    if (!enabled || asked.current) return;
    asked.current = true;
    const bridge = vaultBridge();
    if (!bridge) return;
    api
      .settings()
      .then((s) => bridge.overview(s.projects.map((p) => p.path)))
      .then((o) => setVaults(o.vaults))
      .catch(() => setVaults([]));
  }, [enabled]);
  return vaults;
}
