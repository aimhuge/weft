// app/api/blobs/[orgId]: a signed-in account's way to put blobs straight into R2. These pin the gate (a session and a
// membership row in the org from the URL) and that it answers 503 where it can't, so the uploader falls back.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requestSession, serviceClient, r2Config, planPuts, confirmPuts } = vi.hoisted(() => ({
  requestSession: vi.fn(),
  serviceClient: vi.fn(),
  r2Config: vi.fn(),
  planPuts: vi.fn(),
  confirmPuts: vi.fn(),
}));
vi.mock("@/lib/web-session", () => ({ requestSession, serviceClient }));
vi.mock("@/lib/r2", () => ({ r2Config }));
vi.mock("@/lib/blob-put", async (orig) => ({ ...(await orig<typeof import("@/lib/blob-put")>()), planPuts, confirmPuts }));

const { POST } = await import("./route");

const ORG = "11111111-2222-3333-4444-555555555555";
const SHA = "a".repeat(64);
const R2 = { accountId: "a" };

function member(row: unknown) {
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn(() => Promise.resolve({ data: row })) };
  serviceClient.mockReturnValue({ from: vi.fn(() => query) });
  return query;
}

const post = (body: unknown, org = ORG) =>
  POST(new Request(`https://weft.zip/api/blobs/${org}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({ orgId: org }) });

beforeEach(() => {
  vi.clearAllMocks();
  requestSession.mockResolvedValue({ supabase: {}, user: { id: "u1" } });
  r2Config.mockReturnValue(R2);
  member({ role: "member" });
});

describe("POST /api/blobs/[orgId]", () => {
  it("plans PUTs for a member", async () => {
    const query = member({ role: "member" });
    planPuts.mockResolvedValue({ [SHA]: { url: "u" } });
    const res = await post({ action: "put", blobs: [{ sha: SHA, type: "image/png" }] });
    expect(await res.json()).toEqual({ blobs: { [SHA]: { url: "u" } } });
    expect(query.eq).toHaveBeenCalledWith("org_id", ORG);
    expect(query.eq).toHaveBeenCalledWith("user_id", "u1");
    expect(planPuts).toHaveBeenCalledWith(expect.anything(), R2, ORG, [{ sha: SHA, type: "image/png" }]);
  });

  it("confirms what arrived", async () => {
    confirmPuts.mockResolvedValue({ confirmed: [SHA], missing: [] });
    expect(await (await post({ action: "done", blobs: [{ sha: SHA }] })).json()).toEqual({ confirmed: [SHA], missing: [] });
  });

  it("refuses a bad org, a bad body, no session and a non-member", async () => {
    expect((await post({ action: "put", blobs: [{ sha: SHA }] }, "nope")).status).toBe(400);
    expect((await post({ action: "put", blobs: [] })).status).toBe(400);
    expect((await post({ action: "other", blobs: [{ sha: SHA }] })).status).toBe(400);
    expect((await post("not json")).status).toBe(400);
    requestSession.mockResolvedValueOnce({ supabase: {}, user: null });
    expect((await post({ action: "put", blobs: [{ sha: SHA }] })).status).toBe(401);
    member(null);
    expect((await post({ action: "put", blobs: [{ sha: SHA }] })).status).toBe(403);
    expect(planPuts).not.toHaveBeenCalled();
  });

  it("answers 503 without a service key or R2, and 502 when R2 or the catalog fails", async () => {
    r2Config.mockReturnValueOnce(null);
    expect((await post({ action: "put", blobs: [{ sha: SHA }] })).status).toBe(503);
    serviceClient.mockReturnValueOnce(null);
    expect((await post({ action: "put", blobs: [{ sha: SHA }] })).status).toBe(503);
    planPuts.mockRejectedValueOnce(new Error("blob_mirror: down"));
    expect((await post({ action: "put", blobs: [{ sha: SHA }] })).status).toBe(502);
  });
});
