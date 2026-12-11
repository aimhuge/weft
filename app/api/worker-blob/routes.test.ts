// app/api/worker-blob/route.ts: the only way a worker's key reaches the bucket. These pin the gate: the key is
// checked by hash, the org comes from the worker's row and never from the request, and a Mac's row can't be used.
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const serviceClient = vi.hoisted(() => vi.fn());
vi.mock("@/lib/web-session", () => ({ serviceClient }));
// R2 off unless a test turns it on; its HEAD answers what `r2Has` says.
const r2 = vi.hoisted(() => ({ on: false, has: false }));
vi.mock("@/lib/r2", () => ({
  r2Config: () => (r2.on ? { accountId: "a", accessKeyId: "k", secretAccessKey: "s", bucket: "weft-blobs" } : null),
  r2Key: (org: string, sha: string) => `${org}/${sha}`,
  r2Head: () => Promise.resolve(r2.has ? { bytes: 3 } : null),
  presignGet: (_c: unknown, key: string) => `https://r2.example/${key}`,
}));
const puts = vi.hoisted(() => ({ planPuts: vi.fn(), confirmPuts: vi.fn() }));
vi.mock("@/lib/blob-put", async (orig) => ({ ...(await orig<typeof import("@/lib/blob-put")>()), ...puts }));

const { POST } = await import("./route");

const KEY = `wwk_${"b".repeat(64)}`;
const SHA = "a".repeat(64);
const ORG = "11111111-2222-3333-4444-555555555555";

function setup(worker: { org_id: string } | null, signed: { data: unknown; error: { message: string } | null } = { data: { path: `${ORG}/${SHA}`, token: "t" }, error: null }) {
  const eq = vi.fn().mockReturnThis();
  const query = { select: vi.fn().mockReturnThis(), eq, maybeSingle: vi.fn(() => Promise.resolve({ data: worker })) };
  const createSignedUploadUrl = vi.fn(() => Promise.resolve(signed));
  const from = vi.fn(() => query);
  const bucket = vi.fn(() => ({ createSignedUploadUrl }));
  serviceClient.mockReturnValue({ from, storage: { from: bucket } });
  return { eq, createSignedUploadUrl, bucket };
}

const post = (body: unknown = { sha: SHA }, auth: string | null = `Bearer ${KEY}`) =>
  POST(new Request("https://weft.zip/api/worker-blob", { method: "POST", headers: auth ? { authorization: auth } : {}, body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  r2.on = false;
  r2.has = false;
});

describe("POST /api/worker-blob, straight to R2", () => {
  it("plans and confirms PUTs under the worker's own org", async () => {
    setup({ org_id: ORG });
    r2.on = true;
    puts.planPuts.mockResolvedValue({ [SHA]: { url: "u" } });
    puts.confirmPuts.mockResolvedValue({ confirmed: [SHA], missing: [] });
    expect(await (await post({ action: "put", blobs: [{ sha: SHA, type: "image/png" }], org: "x" })).json()).toEqual({ blobs: { [SHA]: { url: "u" } } });
    expect(puts.planPuts).toHaveBeenCalledWith(expect.anything(), expect.anything(), ORG, [{ sha: SHA, type: "image/png" }]);
    expect(await (await post({ action: "done", blobs: [{ sha: SHA }] })).json()).toEqual({ confirmed: [SHA], missing: [] });
  });

  it("refuses no blobs, says 503 with R2 off and 502 when it fails", async () => {
    setup({ org_id: ORG });
    expect((await post({ action: "put", blobs: [] })).status).toBe(400);
    expect((await post({ action: "put", blobs: [{ sha: SHA }] })).status).toBe(503);
    r2.on = true;
    puts.planPuts.mockRejectedValue(new Error("down"));
    expect((await post({ action: "put", blobs: [{ sha: SHA }] })).status).toBe(502);
  });
});

describe("POST /api/worker-blob", () => {
  it("signs an upload under the worker's own org", async () => {
    const { eq, createSignedUploadUrl, bucket } = setup({ org_id: ORG });
    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ path: `${ORG}/${SHA}`, token: "t" });
    expect(eq).toHaveBeenCalledWith("key_hash", createHash("sha256").update(KEY).digest("hex"));
    expect(eq).toHaveBeenCalledWith("kind", "headless");
    expect(bucket).toHaveBeenCalledWith("weft-blobs");
    expect(createSignedUploadUrl).toHaveBeenCalledWith(`${ORG}/${SHA}`);
  });

  it("ignores an org in the request", async () => {
    const { createSignedUploadUrl } = setup({ org_id: ORG });
    await post({ sha: SHA, org: "99999999-0000-0000-0000-000000000000", path: "other/x" });
    expect(createSignedUploadUrl).toHaveBeenCalledWith(`${ORG}/${SHA}`);
  });

  it.each([[null], ["Bearer nope"], [`Basic ${KEY}`], [`Bearer ${KEY}x`]])("refuses %s as a key", async (auth) => {
    setup({ org_id: ORG });
    expect((await post({ sha: SHA }, auth)).status).toBe(401);
    expect(serviceClient).not.toHaveBeenCalled();
  });

  it("refuses a key no worker holds", async () => {
    const { createSignedUploadUrl } = setup(null);
    expect((await post()).status).toBe(401);
    expect(createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it.each([[{}], [{ sha: "../../etc" }], [{ sha: 1 }], [{ sha: SHA.toUpperCase() }]])("refuses %j as a sha", async (body) => {
    setup({ org_id: ORG });
    expect((await post(body)).status).toBe(400);
  });

  it("refuses a body that isn't JSON", async () => {
    setup({ org_id: ORG });
    const res = await POST(new Request("https://weft.zip/api/worker-blob", { method: "POST", headers: { authorization: `Bearer ${KEY}` }, body: "nope" }));
    expect(res.status).toBe(400);
  });

  it("says when the server has no service key", async () => {
    serviceClient.mockReturnValue(null);
    expect((await post()).status).toBe(503);
  });

  it("reads a blob that's already there as done, and any other storage error as a failure", async () => {
    setup({ org_id: ORG }, { data: null, error: { message: "The resource already exists" } });
    expect(await (await post()).json()).toEqual({ exists: true });
    setup({ org_id: ORG }, { data: null, error: { message: "boom" } });
    expect((await post()).status).toBe(502);
  });
});

describe("POST /api/worker-blob with read", () => {
  const WORKER = { id: "w1", org_id: ORG };

  function setupRead(named: unknown[] | null, signed: { data: unknown; error: { message: string } | null } = { data: { signedUrl: "https://s/x" }, error: null }) {
    const commands = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), contains: vi.fn().mockReturnThis(), limit: vi.fn(() => Promise.resolve({ data: named })) };
    const workers = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn(() => Promise.resolve({ data: WORKER })) };
    const createSignedUrl = vi.fn(() => Promise.resolve(signed));
    serviceClient.mockReturnValue({ from: (t: string) => (t === "cloud_commands" ? commands : workers), storage: { from: () => ({ createSignedUrl }) } });
    return { commands, createSignedUrl };
  }

  it("signs a download for a file an open command to this worker carries", async () => {
    const { commands, createSignedUrl } = setupRead([{ id: "cmd-1" }]);
    const res = await post({ sha: SHA, read: true });
    expect(await res.json()).toEqual({ url: "https://s/x" });
    expect(commands.eq).toHaveBeenCalledWith("org_id", ORG);
    expect(commands.eq).toHaveBeenCalledWith("target_device", "worker:w1");
    expect(commands.in).toHaveBeenCalledWith("status", ["pending", "claimed"]);
    expect(commands.contains).toHaveBeenCalledWith("payload", { attachments: [{ sha: SHA }] });
    expect(createSignedUrl).toHaveBeenCalledWith(`${ORG}/${SHA}`, 120);
  });

  it("refuses a sha no open command names", async () => {
    const { createSignedUrl } = setupRead([]);
    expect((await post({ sha: SHA, read: true })).status).toBe(403);
    setupRead(null);
    expect((await post({ sha: SHA, read: true })).status).toBe(403);
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("signs R2's copy when R2 has it, without asking the bucket", async () => {
    const { createSignedUrl } = setupRead([{ id: "cmd-1" }]);
    r2.on = true;
    r2.has = true;
    expect(await (await post({ sha: SHA, read: true })).json()).toEqual({ url: `https://r2.example/${ORG}/${SHA}` });
    expect(createSignedUrl).not.toHaveBeenCalled();
    r2.has = false;
    expect(await (await post({ sha: SHA, read: true })).json()).toEqual({ url: "https://s/x" });
  });

  it("says when the blob isn't there", async () => {
    setupRead([{ id: "cmd-1" }], { data: null, error: { message: "Object not found" } });
    const res = await post({ sha: SHA, read: true });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Object not found" });
  });
});

describe("POST /api/worker-blob for a host verb's results", () => {
  it("signs a result's upload under results/, which the mirror skips", async () => {
    const { createSignedUploadUrl } = setup({ org_id: ORG });
    expect((await post({ sha: SHA, result: true })).status).toBe(200);
    expect(createSignedUploadUrl).toHaveBeenCalledWith(`${ORG}/results/${SHA}`);
  });

  function sweepSetup(listed: { data: unknown; error: { message: string } | null }, removed: { error: { message: string } | null } = { error: null }) {
    const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn(() => Promise.resolve({ data: { org_id: ORG } })) };
    const list = vi.fn(() => Promise.resolve(listed));
    const remove = vi.fn(() => Promise.resolve(removed));
    serviceClient.mockReturnValue({ from: vi.fn(() => query), storage: { from: vi.fn(() => ({ list, remove })) } });
    return { list, remove };
  }

  it("sweeps the workspace's results over a day old, and only those", async () => {
    const old = new Date(Date.now() - 25 * 60 * 60_000).toISOString();
    const fresh = new Date().toISOString();
    const { list, remove } = sweepSetup({ data: [{ name: "a", created_at: old }, { name: "b", created_at: fresh }, { name: "c" }], error: null });
    const res = await post({ sweep: true });
    expect(await res.json()).toEqual({ removed: 1 });
    expect(list).toHaveBeenCalledWith(`${ORG}/results`, expect.objectContaining({ limit: 1000 }));
    expect(remove).toHaveBeenCalledWith([`${ORG}/results/a`]);
  });

  it("removes nothing when nothing is old, and says when the bucket fails", async () => {
    const none = sweepSetup({ data: [], error: null });
    expect(await (await post({ sweep: true })).json()).toEqual({ removed: 0 });
    expect(none.remove).not.toHaveBeenCalled();
    sweepSetup({ data: null, error: { message: "list failed" } });
    expect((await post({ sweep: true })).status).toBe(502);
    sweepSetup({ data: [{ name: "a", created_at: "2020-01-01T00:00:00Z" }], error: null }, { error: { message: "remove failed" } });
    expect((await post({ sweep: true })).status).toBe(502);
  });
});
