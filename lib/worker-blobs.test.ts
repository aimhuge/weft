import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { BLOB_BUCKET } from "./cloud-sync-types";
import { workerBlobClient, workerBlobReader, workerMayUpload, workerPut, workerResults } from "./worker-blobs";

// A worker's home laid out as a real one: the secrets beside the folders pages come from.
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "worker-home-")));
const worker = path.join(home, ".weft-worker");
const show = path.join(worker, "data", "show");
const work = path.join(worker, "work");
const roots = [show, work];
const put = (rel: string, text = "x") => {
  const file = path.join(worker, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const may = (file: string, r = roots) => workerMayUpload(file, r, home);

afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

describe("workerMayUpload", () => {
  it("takes web files from the show folder and the checkouts", () => {
    expect(may(put("data/show/plan.html"))).toBe(true);
    expect(may(put("data/show/deep/shot.png"))).toBe(true);
    expect(may(put("work/ling/docs/site.css"))).toBe(true);
  });

  it.each(["worker.json", "worker.env", "seal-key.json", "github-credentials", "data/board.json", "data/threads/a.json"])("refuses %s, outside both roots", (rel) => {
    expect(may(put(rel))).toBe(false);
  });

  it("refuses a dot folder or a dot file in a checkout", () => {
    expect(may(put("work/ling/.git/page.html"))).toBe(false);
    expect(may(put("work/ling/.secrets/a.png"))).toBe(false);
    expect(may(put("work/ling/.hidden.html"))).toBe(false);
  });

  it("refuses what isn't a web file, and a token by name", () => {
    expect(may(put("work/ling/config.json"))).toBe(false);
    expect(may(put("work/ling/deploy.pem"))).toBe(false);
    expect(may(put("work/ling/.env.html"))).toBe(false);
    expect(may(put("work/ling/gh-token.html"))).toBe(true); // Only the exact -token suffix is a secret by name.
    expect(may(put("work/ling/gh-token"))).toBe(false);
  });

  it("follows a symlink to where it lands", () => {
    const key = put("worker.json");
    const link = path.join(show, "innocent.html");
    fs.symlinkSync(key, link);
    expect(may(link)).toBe(false);
    const fine = path.join(show, "alias.html");
    fs.symlinkSync(put("data/show/real.html"), fine);
    expect(may(fine)).toBe(true);
  });

  it("refuses a missing file, a missing root and the root itself", () => {
    expect(may(path.join(show, "gone.html"))).toBe(false);
    expect(may(put("data/show/a.html"), [path.join(worker, "nowhere")])).toBe(false);
    expect(workerMayUpload(put("data/show/a.html"), roots, path.join(home, "nobody"))).toBe(false);
    expect(may(show)).toBe(false);
  });
});

function client(answer: { status?: number; body?: unknown; bad?: boolean }, signed: { error: { message: string } | null } = { error: null }) {
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
    Promise.resolve({ ok: (answer.status ?? 200) < 300, status: answer.status ?? 200, json: () => (answer.bad ? Promise.reject(new Error("no json")) : Promise.resolve(answer.body)) } as Response),
  );
  const uploadToSignedUrl = vi.fn(() => Promise.resolve(signed));
  const from = vi.fn(() => ({ uploadToSignedUrl }));
  const made = workerBlobClient("wwk_key", { from }, "https://weft.test", fetcher as unknown as typeof fetch);
  return { bucket: made.storage.from(BLOB_BUCKET), fetcher, uploadToSignedUrl, from };
}

const bytes = Buffer.from("<html>");

describe("workerPut", () => {
  it("puts through the worker route with the key as a bearer", async () => {
    const sha = "e".repeat(64);
    const fetcher = vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "PUT") return Promise.resolve(new Response(null, { status: 200 }));
      const action = (JSON.parse(init?.body as string) as { action: string }).action;
      return Promise.resolve(new Response(JSON.stringify(action === "put" ? { blobs: { [sha]: { url: "https://r2.example/p" } } } : { confirmed: [sha] })));
    });
    expect(await workerPut("wwk_k", "https://weft.example", fetcher as unknown as typeof fetch)("org", sha, new Uint8Array([1]), "image/png")).toBe(true);
    expect(fetcher.mock.calls[0]?.[0]).toBe("https://weft.example/api/worker-blob");
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({ authorization: "Bearer wwk_k" });
  });
});

describe("workerBlobClient", () => {
  it("asks the route with its key, then uploads to the path the route names", async () => {
    const { bucket, fetcher, uploadToSignedUrl, from } = client({ body: { path: "real-org/abc", token: "t" } });
    expect(await bucket.upload("whatever/abc", bytes, { contentType: "text/html" })).toEqual({ error: null });
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe("https://weft.test/api/worker-blob");
    expect(init?.headers).toMatchObject({ authorization: "Bearer wwk_key" });
    expect(init?.body).toBe(JSON.stringify({ sha: "abc" }));
    expect(from).toHaveBeenCalledWith(BLOB_BUCKET);
    expect(uploadToSignedUrl).toHaveBeenCalledWith("real-org/abc", "t", bytes, { contentType: "text/html" });
  });

  it("counts a blob that's already there as uploaded", async () => {
    const { bucket, uploadToSignedUrl } = client({ body: { exists: true } });
    expect(await bucket.upload("o/abc", bytes)).toEqual({ error: null });
    expect(uploadToSignedUrl).not.toHaveBeenCalled();
  });

  it("hands back the route's refusal, and a status when it says nothing", async () => {
    expect(await client({ status: 401, body: { error: "That key isn't a worker's." } }).bucket.upload("o/abc", bytes)).toEqual({ error: { message: "That key isn't a worker's." } });
    expect(await client({ status: 500, bad: true }).bucket.upload("o/abc", bytes)).toEqual({ error: { message: "worker-blob: HTTP 500" } });
  });

  it("passes the storage error on, so the blob store can read 'already exists'", async () => {
    const { bucket } = client({ body: { path: "o/abc", token: "t" } }, { error: { message: "The resource already exists" } });
    expect(await bucket.upload("o/abc", bytes)).toEqual({ error: { message: "The resource already exists" } });
  });

  it("doesn't read blobs back", async () => {
    expect(await client({}).bucket.download("o/abc")).toEqual({ data: null, error: { message: "A worker doesn't read blobs." } });
  });
});

describe("workerBlobReader", () => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const reader = (...answers: Response[]) => {
    const fetcher = vi.fn<typeof fetch>();
    answers.forEach((a) => fetcher.mockResolvedValueOnce(a));
    return { read: workerBlobReader("wwk_key", 10, "https://weft.test", fetcher), fetcher };
  };

  it("asks the route with its key for a read, then fetches the URL it signs", async () => {
    const { read, fetcher } = reader(json({ url: "https://s/x" }), new Response("bytes"));
    expect(await read("abc")).toEqual(Buffer.from("bytes"));
    const [url, init] = fetcher.mock.calls[0] ?? [];
    expect(url).toBe("https://weft.test/api/worker-blob");
    expect(init?.headers).toMatchObject({ authorization: "Bearer wwk_key" });
    expect(init?.body).toBe(JSON.stringify({ sha: "abc", read: true }));
    expect(fetcher.mock.calls[1]?.[0]).toBe("https://s/x");
  });

  it("is null when the route refuses, says nothing, or the file doesn't come", async () => {
    expect(await reader(json({ error: "no" }, 403)).read("abc")).toBeNull();
    expect(await reader(new Response("not json")).read("abc")).toBeNull();
    expect(await reader(json({ url: "https://s/x" }), new Response("gone", { status: 404 })).read("abc")).toBeNull();
  });

  it("doesn't read a body the server says is over the cap", async () => {
    const big = new Response("x", { headers: { "content-length": "11" } });
    expect(await reader(json({ url: "https://s/x" }), big).read("abc")).toBeNull();
  });

  it("uses the site and fetch by default", () => {
    expect(typeof workerBlobReader("wwk_key", 10)).toBe("function");
  });
});

describe("workerResults", () => {
  function results(answers: { status?: number; body?: unknown; bad?: boolean }[], uploadError: { message: string } | null = null) {
    const fetcher = vi.fn<typeof fetch>(() => {
      const a = answers.shift() ?? {};
      return Promise.resolve(new Response(a.bad ? "<html>" : JSON.stringify(a.body ?? {}), { status: a.status ?? 200 }));
    });
    const uploadToSignedUrl = vi.fn(() => Promise.resolve({ error: uploadError }));
    const storage = { from: vi.fn(() => ({ uploadToSignedUrl })) };
    return { r: workerResults("wwk_key", storage, "https://weft.test", fetcher), fetcher, uploadToSignedUrl };
  }

  it("puts a result up under results/ as JSON and answers its sha", async () => {
    const { r, fetcher, uploadToSignedUrl } = results([{ body: { path: "org/results/x", token: "t" } }]);
    const sha = await r.put('{"a":1}');
    expect(sha).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(fetcher.mock.calls[0]?.[1]?.body as string)).toEqual({ sha, result: true });
    expect(uploadToSignedUrl).toHaveBeenCalledWith("org/results/x", "t", Buffer.from('{"a":1}'), { contentType: "application/json" });
  });

  it("counts one already there, and says why one can't go", async () => {
    await expect(results([{ body: { exists: true } }]).r.put("{}")).resolves.toMatch(/^[0-9a-f]{64}$/);
    await expect(results([{ status: 401, body: { error: "That key isn't a worker's." } }]).r.put("{}")).rejects.toThrow("isn't a worker's");
    await expect(results([{ status: 500, bad: true }]).r.put("{}")).rejects.toThrow("worker-blob: HTTP 500");
    await expect(results([{ body: { path: "p", token: "t" } }], { message: "The resource already exists" }).r.put("{}")).resolves.toBeTruthy();
    await expect(results([{ body: { path: "p", token: "t" } }], { message: "quota" }).r.put("{}")).rejects.toThrow("quota");
  });

  it("asks the route to sweep, and counts nothing when it can't", async () => {
    const ok = results([{ body: { removed: 3 } }]);
    await expect(ok.r.sweep()).resolves.toBe(3);
    expect(JSON.parse(ok.fetcher.mock.calls[0]?.[1]?.body as string)).toEqual({ sweep: true });
    await expect(results([{ body: {} }]).r.sweep()).resolves.toBe(0);
    await expect(results([{ status: 503, bad: true }]).r.sweep()).resolves.toBe(0);
  });
});
