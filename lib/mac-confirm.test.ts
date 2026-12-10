import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { acceptConfirm, hashToken, keyFingerprint, maskEmail, peekConfirm, requestConfirm } from "./mac-confirm";

vi.mock("server-only", () => ({}));

const user = { id: "owner", email: "old@example.test" };
const account = { email: "new@example.test", email_confirmed_at: "2026-01-01" };
const device = { id: "mac", user_id: user.id, public_key: Buffer.alloc(32, 1).toString("base64"), name: "<Mac>", revoked_at: null };
const row = { id: "row", device_id: device.id, user_id: user.id, public_key: device.public_key, confirmed_at: null, expires_at: "2027-01-01" };
const now = () => new Date("2026-12-05T00:00:00Z");

function setup(...answers: { data?: unknown; error?: unknown }[]) {
  const getUserById = vi.fn().mockResolvedValue({ data: { user: account } });
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), gt: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), update: vi.fn().mockReturnThis(),
    insert: vi.fn().mockReturnThis(), delete: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockReturnThis(),
    then: (done: (result: unknown) => void) => done(answers.shift()),
  };
  const from = vi.fn(() => query);
  const send = vi.fn().mockResolvedValue(undefined);
  const service = { from, auth: { admin: { getUserById } } } as unknown as SupabaseClient;
  return { deps: { service, origin: "https://weft.zip", send, now, token: () => "test-token" }, query, from, getUserById, send };
}

describe("requesting a Mac confirmation", () => {
  it("uses the current verified account email and stores only the token digest", async () => {
    const { deps, query, send } = setup({ data: device }, { data: null }, {});
    expect(await requestConfirm(deps, user, { deviceId: device.id })).toEqual({ status: 200, json: { sentTo: "n•••@example.test" } });
    expect(query.insert).toHaveBeenCalledWith({ user_id: user.id, device_id: device.id, public_key: device.public_key, token_hash: hashToken("test-token"), sent_to: "n•••@example.test" });
    expect(send).toHaveBeenCalledWith(account.email, expect.stringContaining(keyFingerprint(device.public_key)), expect.stringContaining("https://weft.zip/confirm-mac?t=test-token"), expect.stringContaining("&lt;Mac&gt;"));
  });

  it.each([null, { ...device, user_id: "other" }, { ...device, revoked_at: "yesterday" }])("requires a live device of the requester", async (data) => {
    const { deps, send } = setup({ data });
    expect((await requestConfirm(deps, user, { deviceId: device.id })).status).toBe(404);
    expect(send).not.toHaveBeenCalled();
  });

  it("removes the undelivered pending request so the Mac can retry", async () => {
    const { deps, query, send } = setup({ data: device }, {}, {}, {});
    send.mockRejectedValue(new Error("mail unavailable"));
    expect((await requestConfirm(deps, user, { deviceId: device.id })).status).toBe(502);
    expect(query.delete).toHaveBeenCalledOnce();
    expect(query.eq).toHaveBeenCalledWith("token_hash", hashToken("test-token"));
    expect(query.is).toHaveBeenCalledWith("confirmed_at", null);
  });

  it("checks configuration, account availability and verified email before sending", async () => {
    const { deps, getUserById } = setup();
    expect((await requestConfirm(deps, user, null)).status).toBe(400);
    expect((await requestConfirm({ ...deps, send: null }, user, { deviceId: "mac" })).status).toBe(503);
    getUserById.mockResolvedValueOnce({ data: { user: null }, error: "unavailable" }).mockResolvedValueOnce({ data: { user: { email: "unverified@example.test" } } });
    expect((await requestConfirm(deps, user, { deviceId: "mac" })).status).toBe(503);
    expect((await requestConfirm(deps, user, { deviceId: "mac" })).status).toBe(409);
    expect(maskEmail("unavailable")).toBe("your email");
  });

  it.each([
    [[{ data: device }, { error: true }], 503],
    [[{ data: device }, { data: { created_at: now().toISOString() } }], 429],
    [[{ data: device }, {}, { error: true }], 500],
  ] as const)("handles a failed or throttled reservation", async (answers, expected) => {
    const { deps, send } = setup(...answers);
    expect((await requestConfirm(deps, user, { deviceId: "mac" })).status).toBe(expected);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("confirming a Mac", () => {
  it.each([null, { ...device, revoked_at: "now" }, { ...device, user_id: "other" }, { ...device, public_key: "replacement" }])("requires the original account, device and key", async (data) => {
    const { deps, query } = setup({ data: row }, { data });
    expect(await acceptConfirm(deps, "test-token")).toBe("invalid");
    expect(query.update).not.toHaveBeenCalled();
  });

  it("only updates after acceptance and checks expiration again at write time", async () => {
    const { deps, query } = setup({ data: row }, { data: device }, { data: row }, { data: device }, { data: { id: row.id } });
    expect((await peekConfirm(deps, "test-token")).state).toBe("pending");
    expect(query.update).not.toHaveBeenCalled();
    expect(await acceptConfirm(deps, "test-token")).toBe("confirmed");
    expect(query.gt).toHaveBeenCalledWith("expires_at", now().toISOString());
  });

  it("handles missing, expired and already-used links and write failures", async () => {
    const { deps } = setup({}, { data: { ...row, expires_at: "2025-01-01" } }, { data: device }, { data: { ...row, confirmed_at: "yesterday" } }, { data: device }, { data: row }, { data: device }, { error: true });
    for (const [token, expected] of [["", "invalid"], ["missing", "invalid"], ["old", "expired"], ["used", "confirmed"], ["failure", "invalid"]] as const) {
      expect(await acceptConfirm(deps, token)).toBe(expected);
    }
  });

  it("rechecks when a concurrent click has already consumed the link", async () => {
    const { deps } = setup({ data: row }, { data: device }, {}, { data: { ...row, confirmed_at: "now" } }, { data: device });
    expect(await acceptConfirm(deps, "test-token")).toBe("confirmed");
  });
});
