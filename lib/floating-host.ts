"use client";

// Where a floating list (a dropdown's rows, a menu) draws itself.
//
// A list that is `position: fixed` is placed against the viewport — unless something above it
// makes it a containing block for fixed elements: a `transform`, a `filter`, or a
// `backdrop-filter`. Weft's Settings cards are frosted (`backdrop-blur-xl`), so a list inside
// one is placed against the *card*, not the window, and lands wherever the card happens to sit.
// The list then opens far from the field it belongs to, usually off the screen.
//
// So a list draws itself into a host outside any such ancestor. The host is the dialog's panel
// when the list is inside a dialog (components/Modal.tsx provides it): the panel has no blur of
// its own, so the list is placed against the window, and it stays inside the dialog's stacking
// order and under its click handling — a mousedown on a row must not reach the dialog's
// backdrop and close the dialog.
//
// With no dialog above it, the host is the body, the same way a card's own menu draws itself
// (components/SkillMenu.tsx).

import { createContext, useContext } from "react";

// The element a floating list draws itself into, or null when there is none yet (the dialog's
// panel is only known after it mounts). A list falls back to the body when there is no host.
export const FloatingHostContext = createContext<HTMLElement | null>(null);

export function useFloatingHost(): HTMLElement | null {
  return useContext(FloatingHostContext);
}
