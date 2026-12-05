import { beforeEach, expect, it, vi } from "vitest";

const services = vi.hoisted(() => ({
  rpc: vi.fn(), lookup: vi.fn(), current: vi.fn(), invalidate: vi.fn(), seats: vi.fn(),
}));
vi.mock("@aimhuge/teams", () => ({
  invalidateOrgAccess: services.invalidate, lookupInviteByToken: services.lookup, setCurrentOrg: services.current,
}));
vi.mock("@/lib/web-session", () => ({
  serviceClient: () => ({ rpc: services.rpc }), webUser: () => Promise.resolve({ id: "recipient", email: "actual@example.com" }),
}));
vi.mock("@/lib/billing/seats", () => ({ syncTeamSeatsQuietly: services.seats }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(url); } }));
import { joinWorkspace } from "./actions";

const form = new FormData();
form.set("token", "invite-token");
const previous = { ok: false as const, message: "" };

beforeEach(() => {
  vi.clearAllMocks();
  services.lookup.mockResolvedValue({ org: { id: "o", slug: "team" } });
});

it("uses the signed-in identity and commits before switching workspace", async () => {
  services.rpc.mockResolvedValue({ data: true });
  await expect(joinWorkspace(previous, form)).rejects.toThrow("/team/team?joined=1");
  expect(services.rpc).toHaveBeenCalledWith("accept_vault_invitation", {
    p_token: "invite-token", p_user_id: "recipient", p_email: "actual@example.com",
  });
  expect(services.invalidate).toHaveBeenCalledWith({ orgId: "o", userId: "recipient" });
  expect(services.seats).toHaveBeenCalledTimes(1);
});

it("does not switch workspaces if acceptance loses a race with revocation", async () => {
  services.rpc.mockResolvedValue({ data: false });
  expect(await joinWorkspace(previous, form)).toEqual({ ok: false, message: "This invite link has expired or was revoked." });
  expect(services.current).not.toHaveBeenCalled();
  expect(services.seats).not.toHaveBeenCalled();
});
