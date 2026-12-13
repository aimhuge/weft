"use client";

// Opening Settings → Secrets from elsewhere on the board (the 🔐 drawer's ⚙ and status line, a weft://secrets?share=1
// link): the drawer is for using secrets, the Settings page for managing them (docs/architecture/secrets.md, "The
// drawer and Settings → Secrets"). The board listens for the event and opens Settings (components/use-board-commands.ts).
import { useEffect, useState } from "react";
import { rememberPage } from "./settings-nav";

export const OPEN_SETTINGS_EVENT = "weft:open-settings";
// Settings → Secrets is already open: it switches to the asked vault (a Settings search hit, a second ask).
export const SECRETS_FOCUS_EVENT = "weft:secrets-focus";

// The vault the page should bring into view, until it has.
let focus: string | null = null;

export function openSecretsSettings(vaultId?: string) {
  rememberPage("secrets");
  focus = vaultId ?? null;
  window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
  if (vaultId) window.dispatchEvent(new Event(SECRETS_FOCUS_EVENT));
}

// The page's side: the vault to scroll to, once.
export function takeSecretsFocus(): string | null {
  const id = focus;
  focus = null;
  return id;
}

// The vault Settings → Secrets has open (null: the list of vaults), starting on the one asked for, and moving to each
// one asked for after.
export function useOpenVault() {
  const [open, setOpen] = useState<string | null>(takeSecretsFocus);
  useEffect(() => {
    const onFocus = () => {
      const id = takeSecretsFocus();
      if (id) setOpen(id);
    };
    window.addEventListener(SECRETS_FOCUS_EVENT, onFocus);
    return () => window.removeEventListener(SECRETS_FOCUS_EVENT, onFocus);
  }, []);
  return [open, setOpen] as const;
}
