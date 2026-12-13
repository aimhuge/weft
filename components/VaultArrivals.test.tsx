// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VaultArrival } from "@/lib/vault-arrival";
import type { VaultBridge } from "@/lib/vault-view";

const setUp = vi.fn<(...args: unknown[]) => Promise<unknown>>();
vi.mock("@/lib/vault-arrival-client", () => ({
  arrivalDeps: (bridge: VaultBridge | null, progress: (s: string) => void) => (bridge?.join ? { progress } : null),
}));
vi.mock("@/lib/vault-arrival", async (orig) => ({
  ...(await orig<typeof import("@/lib/vault-arrival")>()),
  setUpArrival: (...args: unknown[]) => setUp(...args),
}));

const { default: VaultArrivals } = await import("./VaultArrivals");

const arrival: VaultArrival = { vaultId: "v1", orgId: "o1", repo: "fotoflo/groovenfill", from: { device: "MacBook-Air-3", person: "Alex" } };
const bridge = { join: vi.fn(), writeBack: vi.fn() } as unknown as VaultBridge;

beforeEach(() => setUp.mockReset());
afterEach(cleanup);

function open(b: VaultBridge = bridge) {
  const notify = vi.fn();
  const reload = vi.fn(() => Promise.resolve());
  render(<VaultArrivals arrivals={[arrival]} bridge={b} notify={notify} reload={reload} />);
  fireEvent.click(screen.getByRole("button", { name: "Set it up" }));
  return { notify, reload };
}

describe("VaultArrivals", () => {
  it("shows nothing with no arrivals or no Accept", () => {
    const { container } = render(<VaultArrivals arrivals={[]} bridge={bridge} notify={vi.fn()} reload={vi.fn()} />);
    expect(container.textContent).toBe("");
    render(<VaultArrivals arrivals={[arrival]} bridge={{} as VaultBridge} notify={vi.fn()} reload={vi.fn()} />);
    expect(screen.queryByText(/was sent/)).toBeNull();
  });

  it("says who sent it to this computer, and sets it up into ~/dev/<name> with .env.local", async () => {
    setUp.mockImplementation((_a, _c, deps) => {
      (deps as { progress: (s: string) => void } | undefined)?.progress("clone");
      return Promise.resolve({ done: true, folder: "/u/dev/groovenfill", page: "p", cardId: "c", envWritten: true });
    });
    const { notify, reload } = open();
    expect(screen.getAllByText(/fotoflo\/groovenfill was sent to this computer by MacBook-Air-3/).length).toBeGreaterThan(0);
    expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("~/dev/groovenfill");
    fireEvent.click(screen.getAllByRole("button", { name: "Set it up" }).at(-1)!);
    await waitFor(() => expect(notify).toHaveBeenCalledWith("fotoflo/groovenfill is set up in /u/dev/groovenfill, .env.local written. Its first card is ready to run."));
    expect(setUp).toHaveBeenCalledWith(arrival, { folder: "~/dev/groovenfill", writeEnv: true }, expect.anything());
    expect(reload).toHaveBeenCalled();
  });

  it("takes another folder, unticks .env.local, and shows a clone error with Try again", async () => {
    setUp.mockImplementation((_a, _c, deps) => {
      if (!deps) return Promise.resolve(null);
      (deps as { progress: (s: string) => void }).progress("clone");
      return Promise.reject(new Error("Your GitHub account can't reach fotoflo/groovenfill."));
    });
    open();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "~/code/g" } });
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getAllByRole("button", { name: "Set it up" }).at(-1)!);
    await screen.findByText(/can't reach/);
    expect(setUp).toHaveBeenCalledWith(arrival, { folder: "~/code/g", writeEnv: false }, expect.anything());
    expect(screen.getByText("✕")).toBeTruthy();
    expect(screen.queryByText("Write .env.local")).toBeNull();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    setUp.mockRejectedValueOnce("plain");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("plain");
  });

  it("has no .env.local box in a shell without writeback, and Later closes it", () => {
    open({ join: vi.fn() } as unknown as VaultBridge);
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Later" }));
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
