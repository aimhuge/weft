import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./client-api", () => ({
  call: vi.fn(() => Promise.resolve({ path: "/u/dev/g" })),
  api: { create: vi.fn(() => Promise.resolve({ card: { id: "card-9" } })) },
}));
vi.mock("./open-card", () => ({ openCardById: vi.fn() }));
vi.mock("./open-in-pane", () => ({ openInPane: vi.fn() }));

const client = await import("./client-api");
const { arrivalApi, arrivalDeps } = await import("./vault-arrival-client");

beforeEach(() => vi.clearAllMocks());

describe("arrivalApi", () => {
  it("posts the clone with its folder, and the welcome", async () => {
    await arrivalApi.cloneInto("a/g", "~/dev/g");
    expect(client.call).toHaveBeenCalledWith("POST", "/api/repos/clone", { fullName: "a/g", folder: "~/dev/g" });
    await arrivalApi.welcome({ folder: "/f", repo: "a/g", from: "m", envWritten: true });
    expect(client.call).toHaveBeenCalledWith("POST", "/api/repos/welcome", { folder: "/f", repo: "a/g", from: "m", envWritten: true });
  });
});

describe("arrivalDeps", () => {
  it("is null without Accept", () => {
    expect(arrivalDeps(null, vi.fn())).toBeNull();
    expect(arrivalDeps({} as never, vi.fn())).toBeNull();
  });

  it("clones through the route and makes the first card unstarted", async () => {
    const join = vi.fn();
    const deps = arrivalDeps({ join } as never, vi.fn());
    expect(await deps?.clone("a/g", "~/dev/g")).toBe("/u/dev/g");
    expect(await deps?.createCard({ title: "t", prompt: "p", cwd: "/f", page: "file:///w", backend: "codex" })).toBe("card-9");
    expect(client.api.create).toHaveBeenCalledWith({ title: "t", prompt: "p", cwd: "/f", page: "file:///w", backend: "codex", start: false });
    expect(deps?.writeBack).toBeUndefined();
  });
});
