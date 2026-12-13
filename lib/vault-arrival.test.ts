import { describe, expect, it, vi } from "vitest";
import { arrivalText, defaultFolder, joinOf, setUpArrival, setupText, type SetupDeps, type VaultArrival } from "./vault-arrival";

const arrival: VaultArrival = { vaultId: "v1", orgId: "o1", repo: "fotoflo/groovenfill", from: { device: "MacBook-Air-3", person: "Alex" } };

function deps(over: Partial<SetupDeps> = {}): SetupDeps & { steps: string[] } {
  const steps: string[] = [];
  return {
    steps,
    clone: vi.fn(() => Promise.resolve("/Users/u/dev/groovenfill")),
    join: vi.fn(() => Promise.resolve({ joined: true })),
    writeBack: vi.fn(() => Promise.resolve({ written: true as const, file: ".env.local", gitignoreAdded: false })),
    welcome: vi.fn(() => Promise.resolve({ page: "file:///w/index.html", prompt: "run it", backend: "claude" })),
    createCard: vi.fn(() => Promise.resolve("card-1")),
    openPane: vi.fn(),
    openCard: vi.fn(),
    progress: (s) => steps.push(s),
    ...over,
  };
}

describe("words", () => {
  it("says who sent it to this computer", () => {
    expect(arrivalText(arrival)).toBe("fotoflo/groovenfill was sent to this computer by MacBook-Air-3");
    expect(arrivalText({ ...arrival, from: { device: "", person: "Ana" } })).toMatch(/by Ana$/);
    expect(arrivalText({ ...arrival, from: { device: "", person: "" } })).toBe("fotoflo/groovenfill was sent to this computer");
  });

  it("defaults to ~/dev/<name>", () => {
    expect(defaultFolder("fotoflo/groovenfill")).toBe("~/dev/groovenfill");
    expect(defaultFolder("odd")).toBe("~/dev/odd");
  });

  it("rebuilds the granted join Accept takes", () => {
    expect(joinOf(arrival)).toEqual({ vaultId: "v1", orgId: "o1", repo: "fotoflo/groovenfill", state: "granted", fingerprint: "", from: arrival.from });
  });
});

describe("setUpArrival", () => {
  it("clones, accepts, writes .env.local, then opens the welcome and a first card", async () => {
    const d = deps();
    const r = await setUpArrival(arrival, { folder: "~/dev/groovenfill", writeEnv: true }, d);
    expect(r).toEqual({ done: true, folder: "/Users/u/dev/groovenfill", page: "file:///w/index.html", cardId: "card-1", envWritten: true });
    expect(d.steps).toEqual(["clone", "accept", "env", "welcome", "done"]);
    expect(d.clone).toHaveBeenCalledWith("fotoflo/groovenfill", "~/dev/groovenfill");
    expect(d.join).toHaveBeenCalledWith("/Users/u/dev/groovenfill", joinOf(arrival));
    expect(d.welcome).toHaveBeenCalledWith({ folder: "/Users/u/dev/groovenfill", repo: "fotoflo/groovenfill", from: "MacBook-Air-3", envWritten: true });
    expect(d.createCard).toHaveBeenCalledWith({ title: "▶️ Run groovenfill", prompt: "run it", cwd: "/Users/u/dev/groovenfill", page: "file:///w/index.html", backend: "claude" });
    expect(d.openPane).toHaveBeenCalledWith("file:///w/index.html");
    expect(d.openCard).toHaveBeenCalledWith("card-1");
  });

  it("stops after the clone when Touch ID is cancelled", async () => {
    const d = deps({ join: vi.fn(() => Promise.resolve({ denied: true })) });
    expect(await setUpArrival(arrival, { folder: "~/x", writeEnv: true }, d)).toEqual({ denied: true, folder: "/Users/u/dev/groovenfill" });
    expect(d.writeBack).not.toHaveBeenCalled();
    expect(d.createCard).not.toHaveBeenCalled();
  });

  it("skips .env.local when unticked or the shell can't, and keeps why it refused", async () => {
    const off = deps();
    expect(await setUpArrival(arrival, { folder: "~/x", writeEnv: false }, off)).toMatchObject({ envWritten: false });
    expect(off.writeBack).not.toHaveBeenCalled();
    expect(await setUpArrival(arrival, { folder: "~/x", writeEnv: true }, deps({ writeBack: undefined }))).toMatchObject({ envWritten: false });
    const refused = deps({ writeBack: vi.fn(() => Promise.resolve({ refused: "a hand-written .env.local is there" })) });
    expect(await setUpArrival(arrival, { folder: "~/x", writeEnv: true }, refused)).toMatchObject({ envWritten: false, envNote: "a hand-written .env.local is there" });
  });

  it("passes a clone failure through, before asking for Touch ID", async () => {
    const d = deps({ clone: vi.fn(() => Promise.reject(new Error("Your GitHub account can't reach it"))) });
    await expect(setUpArrival(arrival, { folder: "~/x", writeEnv: true }, d)).rejects.toThrow("can't reach");
    expect(d.join).not.toHaveBeenCalled();
  });

  it("names the person when the computer has no name, and a repo without an owner", async () => {
    const d = deps();
    await setUpArrival({ ...arrival, repo: "solo", from: { device: "", person: "Ana" } }, { folder: "~/x", writeEnv: false }, d);
    expect(d.welcome).toHaveBeenCalledWith(expect.objectContaining({ from: "Ana" }));
    expect(d.createCard).toHaveBeenCalledWith(expect.objectContaining({ title: "▶️ Run solo" }));
  });
});

describe("setupText", () => {
  it("says what happened", () => {
    expect(setupText("a/b", { denied: true, folder: "/f" })).toBe("Cloned a/b into /f. Accept its secrets from 🔐 when you're ready.");
    expect(setupText("a/b", { done: true, folder: "/f", page: "p", cardId: "c", envWritten: true })).toBe("a/b is set up in /f, .env.local written. Its first card is ready to run.");
    expect(setupText("a/b", { done: true, folder: "/f", page: "p", cardId: "c", envWritten: false, envNote: "no" })).toBe("a/b is set up in /f. .env.local not written: no. Its first card is ready to run.");
    expect(setupText("a/b", { done: true, folder: "/f", page: "p", cardId: "c", envWritten: false })).toBe("a/b is set up in /f. Its first card is ready to run.");
  });
});
