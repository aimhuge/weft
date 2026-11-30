"use client";

// The model typeahead: the field you pick a model in, everywhere Weft picks one.
//
// It is a combobox, not a native <select>. A native menu can't be typed into, can't be searched,
// and draws its own list wherever the OS feels like — which on a short window is off the bottom of
// the screen, and on a board with a browser pane on the right, under the pane. This one draws its
// own list: it opens below the field when there's room and above it when there isn't, and is
// clamped to the area the page can draw over (lib/float-place.ts), so it never runs off the edge.
//
// Typing filters the rows across every CLI at once; ↑/↓ move the highlight, Enter picks, Escape
// closes. The rows come from lib/model-options.ts, so every menu in Weft says the same thing.

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { areaWithin, currentArea } from "@/lib/float-place";
import { placeDropdown } from "@/lib/dropdown-place";
import { useFloatingHost } from "@/lib/floating-host";
import { useOpenList } from "@/lib/open-list";
import { filterGroups, labelFor, type ModelOption } from "@/lib/model-options";
import Icon from "./Icon";

// How tall the list may be before it scrolls.
const MAX_LIST_HEIGHT = 480;

// How wide the field is, in the input's own characters. It is the field's min-content width, so
// a row that gives the picker room (a flex child with `shrink-0`) measures it, and a row that
// doesn't — the picker as a bare flex child of a Settings row — can still shrink to it rather
// than to nothing. An input's `size` is what gives it a min-content width; without one the
// field collapses and its text spills past the box.
const INPUT_SIZE = 22;

export interface ModelTypeaheadProps {
  // The picked model id, or the "let the CLI choose" value.
  value: string;
  // The rows, grouped by the CLI that serves them.
  groups: { backend: string; heading: string; rows: ModelOption[] }[];
  onChange: (value: string) => void;
  // The field's own label, for the screen reader.
  label: string;
  // The class on the input; a caller that draws the box around it passes a bare one.
  className?: string;
  // The class on the button that opens the list; the default is a chevron.
  triggerClassName?: string;
  // Placeholder text for the field while it is empty.
  placeholder?: string;
  // Whether the field shows the picked model's name (true) or is a bare search box (false).
  showValue?: boolean;
}

export default function ModelTypeahead({
  value,
  groups,
  onChange,
  label,
  className = "",
  triggerClassName = "",
  placeholder = "Search models",
  showValue = true,
}: ModelTypeaheadProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [spot, setSpot] = useState<{ left: number; top: number; width: number; maxHeight: number; side: "below" | "above" } | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // The frame show() focuses the field on. A pick or close before it runs cancels it, or a click elsewhere in
  // that frame (into the message box, say) would have its focus taken back and its typing land in this field.
  const focusFrame = useRef(0);
  // The ids the field and the group headings point at. Built from useId, not the label: a label has
  // spaces, and an id with spaces reads as several ids to aria-controls and aria-labelledby.
  const listId = useId();
  // Whether this menu is the open one. Only one model list is open at a time, the way a native
  // menu behaves: opening a second one closes the first (lib/open-list.ts).
  const [open, setOpen] = useOpenList(listId);
  // Where the list draws itself: the dialog's panel when there is one, the body otherwise. The list
  // is `position: fixed`, and a `backdrop-filter` ancestor (a Settings card is frosted) would make
  // that ancestor the list's containing block, so the list's window coordinates would be measured
  // from the card and it would land far from its field. The host has no blur of its own
  // (lib/floating-host.ts).
  const host = useFloatingHost();

  const filtered = useMemo(() => filterGroups(groups, query), [groups, query]);

  // The rows in the order they read, so the arrow keys walk the list as it looks.
  const rows = useMemo(() => filtered.flatMap((g) => g.rows), [filtered]);

  const current = Math.min(active, Math.max(0, rows.length - 1));

  const chosen = useMemo(() => labelFor(value, groups), [value, groups]);

  // The list's place: below the field when there's room, above it when there isn't, and always
  // inside the area the page can draw over.
  //
  // The area is the window's visible area, narrowed to the host's own bounds when the list is
  // drawn inside a dialog — otherwise the list believes there is room below the field that the
  // dialog does not have, and runs past the dialog's bottom edge (lib/float-place.ts).
  //
  // The place is only read while the list is open, so a closed list leaves the last one alone
  // rather than clearing it: opening again measures afresh.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const el = field.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const h = host?.getBoundingClientRect() ?? null;
      const placement = placeDropdown(
        { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width },
        areaWithin(currentArea(), h),
        { width: Math.max(r.width, 220), height: MAX_LIST_HEIGHT },
      );
      setSpot({ left: placement.left, top: placement.top, width: placement.width, maxHeight: placement.maxHeight, side: placement.side });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, filtered.length, host]);

  useEffect(() => {
    if (!open) cancelAnimationFrame(focusFrame.current);
  }, [open]);

  // A click outside closes the list.
  //
  // The listener is on the capture phase, so it runs before any ancestor can stop the event's
  // propagation. A Settings card stops a mousedown in its own handler (so clicking a card doesn't
  // reach the dialog's backdrop and close the dialog), and a bubble-phase listener on the document
  // would never see that click — the list stayed open when you clicked away from it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      // The list is drawn in a portal (out of the field's own tree), so it is not inside `root`:
      // a click on a row counts as inside, or the list would close before the row's click landed.
      if (root.current?.contains(target) || list.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown, true);
    return () => document.removeEventListener("mousedown", onDown, true);
  }, [open, setOpen]);

  // The highlighted row stays in view while arrowing through the list.
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current, open]);

  const show = useCallback(() => {
    setQuery("");
    setActive(0);
    setOpen(true);
    // The field takes the focus so the user can type straight away.
    focusFrame.current = requestAnimationFrame(() => input.current?.focus());
  }, [setOpen]);

  const pick = useCallback(
    (next: string) => {
      cancelAnimationFrame(focusFrame.current);
      onChange(next);
      setOpen(false);
      setQuery("");
      input.current?.blur();
    },
    [onChange, setOpen],
  );

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.stopPropagation();
      setOpen(false);
      input.current?.blur();
      return;
    }
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        show();
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => (rows.length ? (i + 1) % rows.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (rows.length ? (i - 1 + rows.length) % rows.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = rows[current];
      if (row) pick(row.value);
    }
  }

  return (
    <div ref={root} className="relative inline-block max-w-full">
      <div ref={field} className="relative flex items-center">
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label={label}
          value={open ? query : showValue ? chosen : ""}
          placeholder={open ? placeholder : showValue ? chosen : placeholder}
          onFocus={() => {
            if (!open) show();
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            if (!open) setOpen(true);
          }}
          onKeyDown={onKeyDown}
          spellCheck={false}
          size={INPUT_SIZE}
          className={`bg-transparent outline-none placeholder:text-faint ${className}`}
        />
        <button
          type="button"
          tabIndex={-1}
          aria-label="Show models"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => (open ? setOpen(false) : show())}
          className={`pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 text-muted ${triggerClassName}`}
        >
          <Icon name="chevronDown" size={12} />
        </button>
      </div>

      {open && spot &&
        createPortal(
          <div
            ref={list}
            id={listId}
            role="listbox"
            aria-label={label}
            // A click on a row would blur the field and close the list before the click lands.
            onMouseDown={(e) => e.preventDefault()}
            // The field usually sits inside a <label>, and a click inside a label focuses its input, which
            // opened the list again right after a pick. Cancelling the click keeps the pick's close.
            onClick={(e) => e.preventDefault()}
            className="fixed z-50 overflow-y-auto rounded-lg border border-line bg-panel p-1 shadow-2xl"
            // A list that opens above hangs off the field's top edge and grows upward: the
            // transform pulls it up by its own height, so there is no gap between it and the
            // field however tall it turns out to be.
            style={
              spot.side === "above"
                ? { left: spot.left, top: spot.top, width: spot.width, maxHeight: spot.maxHeight, transform: "translateY(-100%)" }
                : { left: spot.left, top: spot.top, width: spot.width, maxHeight: spot.maxHeight }
            }
          >
            {rows.length === 0 && <p className="px-2.5 py-2 text-[12px] text-muted">No model matches “{query.trim()}”.</p>}
            {filtered.map((group) => (
              // Each CLI's rows are a group named by its heading, as the native menu's optgroups were.
              <div
                key={group.backend}
                role={group.heading ? "group" : undefined}
                aria-labelledby={group.heading ? `${listId}-${group.backend}` : undefined}
                className="mb-1 last:mb-0"
              >
                {group.heading && (
                  <p id={`${listId}-${group.backend}`} className="px-2.5 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-wide text-faint">
                    {group.heading}
                  </p>
                )}
                {group.rows.map((row) => {
                  const i = rows.indexOf(row);
                  return (
                    <div
                      key={`${group.backend}:${row.value}`}
                      role="option"
                      aria-selected={i === current}
                      onMouseMove={() => setActive(i)}
                      onClick={() => pick(row.value)}
                      className={`flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 ${
                        i === current ? "bg-accent text-on-accent" : "text-ink"
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate text-[12.5px]">{row.label}</span>
                      {row.id && <span className={`max-w-[120px] shrink-0 truncate text-[11px] ${i === current ? "opacity-80" : "text-faint"}`}>{row.id}</span>}
                      {row.note && (
                        <span className={`shrink-0 text-[10.5px] ${i === current ? "opacity-80" : "text-faint"}`}>{row.note}</span>
                      )}
                      {i === current && <Icon name="check" size={12} className="shrink-0" />}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>,
          host ?? document.body,
        )}
    </div>
  );
}
