// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ThisMacAccount } from "./ThisMacAccount";

afterEach(() => {
  cleanup();
  delete (window as { weft?: unknown }).weft;
});

it("reads once on mount and refreshes after sending a confirmation", async () => {
  const accountStatus = vi.fn()
    .mockResolvedValueOnce({ keychain: "elsewhere", confirm: { state: "none" } })
    .mockResolvedValue({ keychain: "elsewhere", confirm: { state: "sent", sentTo: "a•••@example.org" } });
  const confirmMac = vi.fn().mockResolvedValue({});
  (window as { weft?: unknown }).weft = { vault: { accountStatus, confirmMac } };
  const panel = render(<ThisMacAccount />);
  const confirm = await screen.findByRole("button", { name: "Confirm by email" });
  panel.rerender(<ThisMacAccount />);
  expect(accountStatus).toHaveBeenCalledTimes(1);
  fireEvent.click(confirm);
  await screen.findByText(/Check a•••@example.org/);
  expect(accountStatus).toHaveBeenCalledTimes(2);
  expect(confirmMac).toHaveBeenCalledOnce();
});

it("shows the named holder without offering to resend after confirmation", async () => {
  const accountStatus = vi.fn().mockResolvedValue({ keychain: "unavailable", confirm: { state: "confirmed", holder: "Mac mini" } });
  (window as { weft?: unknown }).weft = { vault: { accountStatus, confirmMac: vi.fn() } };
  render(<ThisMacAccount />);
  await screen.findByText(/Confirmed · waiting for Mac mini/);
  expect(screen.queryByRole("button")).toBeNull();
});

it("offers email for vaults the holder has yet to seal to this iCloud Keychain", async () => {
  const accountStatus = vi.fn().mockResolvedValue({ keychain: "ready", confirm: { state: "none" } });
  (window as { weft?: unknown }).weft = { vault: { accountStatus, confirmMac: vi.fn() } };
  render(<ThisMacAccount />);
  await screen.findByRole("button", { name: "Confirm by email" });
});
