// /confirm-mac?t=<token> — the page the "Confirm this Mac" email links to (lib/mac-confirm.ts). It names the Mac and its
// fingerprint and waits for a press: opening the link confirms nothing, so a mail scanner can't confirm a Mac.
import { Suspense } from "react";
import { connection } from "next/server";
import { peekConfirm } from "@/lib/mac-confirm";
import { serviceClient } from "@/lib/web-session";

export const metadata = { title: "Confirm this Mac · Weft", robots: { index: false }, referrer: "no-referrer" };

const WRAP = "mx-auto flex min-h-screen max-w-[440px] flex-col justify-center gap-4 px-5 text-[15px] leading-relaxed";

const DONE: Record<string, string> = {
  confirmed: "Confirmed. Your Macs that have your vaults send them to it the next time one of them is open.",
  expired: "This link has expired. Ask again from Settings → Devices on that Mac.",
  invalid: "This link doesn't work any more. Ask again from Settings → Devices on that Mac.",
};

type ConfirmProps = { searchParams: Promise<{ t?: string | string[] }> };

async function Confirmation({ searchParams }: ConfirmProps) {
  await connection();
  const query = await searchParams;
  const t = typeof query.t === "string" ? query.t : "";
  const service = serviceClient();
  const peek = service ? await peekConfirm({ service }, t) : { state: "invalid" as const };
  if (peek.state !== "pending") return <main className={WRAP}><h1 className="text-[20px] font-semibold">🔐 Confirm this Mac</h1><p>{DONE[peek.state]}</p></main>;
  return (
    <main className={WRAP}>
      <h1 className="text-[20px] font-semibold">🔐 Confirm this Mac</h1>
      <p>
        <b>{peek.name}</b> asks to open your secrets. Check that Settings → Devices on it shows this fingerprint:
      </p>
      <code className="rounded-md bg-black/5 px-3 py-2 font-mono text-[14px] break-all">{peek.fingerprint}</code>
      <p className="text-[13px] opacity-70">Confirming lets your Macs that have your vaults send them to it, with every key, production too. If it isn&apos;t yours, close this page and remove it in Settings → Devices.</p>
      <form method="post" action="/api/devices/confirm/accept">
        <input type="hidden" name="t" value={t} />
        <button type="submit" className="rounded-md bg-[#c2571a] px-4 py-2 font-medium text-white">
          Confirm {peek.name}
        </button>
      </form>
    </main>
  );
}

export default function ConfirmMac(props: ConfirmProps) {
  return (
    <Suspense fallback={<main className={WRAP}>Checking this Mac…</main>}>
      <Confirmation {...props} />
    </Suspense>
  );
}
