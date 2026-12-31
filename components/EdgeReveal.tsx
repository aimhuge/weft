"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

const STRIP = 8; // px the column takes while folded: a hover target on the window's right edge.
const CLOSE_DELAY = 250; // ms the column stays after the pointer leaves, so a slip off the edge doesn't snap it shut.

// The show column (docs/architecture/show-rail.md) folded to a thin edge strip until the pointer reaches the right edge
// of the card's workspace. It stays open while the pointer is over it, a child has focus, or it's pinned (the edge handle is a
// button: Enter/Space or a tap pins it, for keyboards and touch), and folds ~250 ms after the pointer leaves. Folded,
// it takes only STRIP px, so the page beside it reclaims the rest; opening re-lays the page out, so nothing floats
// over the native browser view.
export default function EdgeReveal({ width, children }: { width: number; children: ReactNode }) {
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  const [pinned, setPinned] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const enter = () => {
    clearTimeout(timer.current);
    setHover(true);
  };
  const leave = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHover(false), CLOSE_DELAY);
  };
  const open = hover || focus || pinned;
  return (
    <div
      data-edge-reveal={open ? "open" : "folded"}
      onPointerEnter={enter}
      onPointerLeave={leave}
      onFocus={() => setFocus(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocus(false);
      }}
      className="relative flex min-h-0 shrink-0 overflow-hidden transition-[width] duration-150 motion-reduce:transition-none"
      style={{ width: open ? width : STRIP }}
    >
      {/* Always mounted, only clipped while folded: the rail keeps following the chat and capturing pages. */}
      <div data-column="show" className="flex min-h-0 shrink-0" style={{ width }}>
        {children}
      </div>
      {/* The 8 px edge handle stays put when it opens, so a tap or Enter/Space still lands: it pins the rail open (or lets it fold). */}
      <button
        type="button"
        onClick={() => setPinned((p) => !p)}
        aria-pressed={pinned}
        aria-label={pinned ? "Let the history rail fold away" : "Keep the history rail open"}
        title={pinned ? "Let it fold away" : "History: hover the edge, or click to keep open"}
        className={`absolute inset-y-0 left-0 z-10 w-2 cursor-pointer border-l border-line ${open ? "bg-transparent" : "bg-sunken"} ${pinned ? "border-accent" : ""} hover:bg-accent/10`}
      />
    </div>
  );
}
