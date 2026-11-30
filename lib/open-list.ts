"use client";

// One open list at a time.
//
// Every model menu in Weft draws its own list (components/ModelTypeahead.tsx), and each one keeps
// its own "open" state — so opening a second menu left the first one's list on screen, the two
// overlapping each other over the page. A native <select> can't do that: opening one closes the
// other. These lists should behave the same way.
//
// So the open menus share one registry: a menu that opens takes the registry, and a menu that
// holds the registry and then loses it (another menu opened, or this one closed) closes itself.
// The registry holds the id of the open menu, not the menu itself, so a menu that unmounts while
// open doesn't leave a stale entry behind.

import { useCallback, useEffect, useState } from "react";

let openId: string | null = null;
const listeners = new Set<(id: string | null) => void>();

function announce(id: string | null) {
  if (openId === id) return;
  openId = id;
  for (const listener of listeners) listener(openId);
}

/**
 * Whether this menu is the open one, and how to open or close it. The menu that holds the
 * registry is open; every other menu is closed, so opening a second menu closes the first.
 */
export function useOpenList(id: string): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(openId === id);

  useEffect(() => {
    const listener = (current: string | null) => setOpen(current === id);
    listeners.add(listener);
    // The registry may already name another menu; make sure this one agrees.
    listener(openId);
    return () => {
      listeners.delete(listener);
      // A menu that goes away while it is the open one gives the registry back, so the next menu
      // to open starts from a clean state.
      if (openId === id) announce(null);
    };
  }, [id]);

  // The setter is stable, so a caller can put it in a callback's dependency list.
  const set = useCallback(
    (next: boolean) => {
      setOpen(next);
      if (next) announce(id);
      else if (openId === id) announce(null);
    },
    [id],
  );

  return [open, set];
}
