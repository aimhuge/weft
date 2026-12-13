// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VaultSendTarget } from "@/lib/vault-shared";
import type { VaultBridge, VaultSummary } from "@/lib/vault-view";
import { SendOffer, ThisMacFingerprint } from "./VaultSendPicker";

afterEach(() => {
  cleanup();
  delete (window as { weft?: unknown }).weft;
});

const mini: VaultSendTarget = { id: "mini", name: "Mac mini", person: "Alex", mine: true, fingerprint: "a1b2 c3d4 e5f6 7890 abcd ef01 2345 6789", lastSeenAt: null };
const ana: VaultSendTarget = { id: "ana", name: "MacBook", person: "Ana", mine: false, fingerprint: "ffff 0000 ffff 0000 ffff 0000 ffff 0000", lastSeenAt: null };
const shared = { org: { id: "o1", slug: "acme", name: "Acme" }, vaultId: "v1", keyVersion: 2, serverVersion: 1, recoveryShownAt: null };
const vault: VaultSummary = { id: "github:aimhuge/weft", label: "aimhuge/weft", folder: "/w", folders: ["/w"], secrets: [], nudge: null, shared };

describe("SendOffer", () => {
  it("lists the Macs with their fingerprints, ticks your own, and sends the picked ones", async () => {
    const sendTargets = vi.fn(() => Promise.resolve([mini, ana]));
    const sendTo = vi.fn(() => Promise.resolve({ sent: ["Mac mini"], failed: [] }));
    const notify = vi.fn();
    render(<SendOffer vault={vault} bridge={{ sendTargets, sendTo } as unknown as VaultBridge} notify={notify} />);
    fireEvent.click(screen.getByText("Send to…"));
    await screen.findByText(mini.fingerprint);
    expect(sendTargets).toHaveBeenCalledWith("o1", "v1");
    expect(screen.getByText(ana.fingerprint)).toBeTruthy();
    const [mineBox, anaBox] = screen.getAllByRole<HTMLInputElement>("checkbox");
    expect(mineBox!.checked).toBe(true);
    expect(anaBox!.checked).toBe(false);
    fireEvent.click(screen.getByText("Send"));
    await waitFor(() => expect(sendTo).toHaveBeenCalledWith("v1", "o1", ["mini"]));
    expect((notify.mock.calls[0] as unknown as [Error])[0].message).toBe("Sent to Mac mini: accept it there.");
  });

  it("keeps a teammate's Mac ticked: a tick doesn't re-fetch and reset the picks", async () => {
    const sendTargets = vi.fn(() => Promise.resolve([mini, ana]));
    const sendTo = vi.fn(() => Promise.resolve({ sent: ["Mac mini", "MacBook"], failed: [] }));
    render(<SendOffer vault={vault} bridge={{ sendTargets, sendTo } as unknown as VaultBridge} notify={vi.fn()} />);
    fireEvent.click(screen.getByText("Send to…"));
    await screen.findByText(ana.fingerprint);
    fireEvent.click(screen.getAllByRole<HTMLInputElement>("checkbox")[1]!);
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getAllByRole<HTMLInputElement>("checkbox")[1]!.checked).toBe(true);
    expect(sendTargets).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("Send to 2 computers"));
    await waitFor(() => expect(sendTo).toHaveBeenCalledWith("v1", "o1", ["mini", "ana"]));
  });

  it("says when there's no other Mac yet, and can't send nothing", async () => {
    render(<SendOffer vault={vault} bridge={{ sendTargets: () => Promise.resolve([]), sendTo: vi.fn() } as unknown as VaultBridge} notify={vi.fn()} />);
    fireEvent.click(screen.getByText("Send to…"));
    await screen.findByText(/No other computer to send to yet/);
    expect(screen.getByText<HTMLButtonElement>("Send").disabled).toBe(true);
  });

  it("isn't offered on a local vault or an older shell", () => {
    const { container } = render(<SendOffer vault={{ ...vault, shared: undefined }} bridge={{ sendTargets: vi.fn(), sendTo: vi.fn() } as unknown as VaultBridge} notify={vi.fn()} />);
    expect(container.textContent).toBe("");
    render(<SendOffer vault={vault} bridge={{} as VaultBridge} notify={vi.fn()} />);
    expect(screen.queryByText("Send to…")).toBeNull();
  });
});

describe("ThisMacFingerprint", () => {
  it("shows this Mac's fingerprint in the same groups the sender sees", async () => {
    (window as { weft?: unknown }).weft = { vault: { devices: { fingerprint: () => Promise.resolve("a1b2c3d4e5f67890abcdef0123456789") } } };
    render(<ThisMacFingerprint />);
    expect(await screen.findByText("a1b2 c3d4 e5f6 7890 abcd ef01 2345 6789")).toBeTruthy();
  });
});
