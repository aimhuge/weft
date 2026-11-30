"use client";

// The New thread dialog's Ask switch, in its footer beside Start (no row of its own): on, the card is a quick question
// whose reply is the answer, filed in Done and tagged ask (lib/ask-mode.ts).
import { useUiText } from "@/lib/ui-language";

export function AskSwitch({ on, onSet }: { on: boolean; onSet: (on: boolean) => void }) {
  const t = useUiText();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onSet(!on)}
      title={t("Ask: a quick question. The reply is the answer, and the card files itself in Done, tagged ask.")}
      className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] ${on ? "border-accent bg-accent/10 text-ink" : "border-line-strong text-muted hover:bg-sunken"}`}
    >
      <span aria-hidden className={`h-2 w-2 rounded-full ${on ? "bg-accent" : "bg-line-strong"}`} />
      {t("Ask")}
    </button>
  );
}
