import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createIncoming, incomingNotice, newIncoming } from "./vault-incoming.cjs";
import { hashOf } from "./vault-sync-files.cjs";

type Join = { vaultId: string; orgId: string; repo: string; state: "none" | "asked" | "granted"; fingerprint: string; from?: { device: string; person: string } };
const join = (over: Partial<Join>): Join => ({ vaultId: "v1", orgId: "o1", repo: "aimhuge/weft", state: "granted", fingerprint: "f", from: { device: "m5air", person: "Alex" }, ...over });
const joins = (...list: Join[]) => new Map(list.map((j) => [j.repo, j]));

describe("newIncoming", () => {
  it("tells once about a vault sent here and not opened yet", () => {
    const told = new Set<string>();
    const sent = join({});
    expect(newIncoming({ joins: joins(sent), told, opened: () => false })).toEqual([sent]);
    expect(newIncoming({ joins: joins(sent), told, opened: () => false })).toEqual([]);
  });

  it("leaves out an approved Ask to join, a Mac still asking, and a vault already opened", () => {
    const list = joins(join({ repo: "a/approved", vaultId: "1", from: undefined }), join({ repo: "a/asked", vaultId: "2", state: "asked" }), join({ repo: "a/open", vaultId: "3" }));
    expect(newIncoming({ joins: list, told: new Set(), opened: (repo) => repo === "a/open" })).toEqual([]);
  });
});

describe("incomingNotice", () => {
  it("names the sending Mac and the repo", () => {
    expect(incomingNotice([join({})])).toEqual({ title: "🔐 A vault was sent to this Mac", body: "m5air shared aimhuge/weft with this Mac. Open 🔐 to accept." });
    expect(incomingNotice([join({}), join({ vaultId: "v2" })])?.body).toMatch(/^2 vaults/);
    expect(incomingNotice([join({ from: { device: "", person: "" } })])?.body).toMatch(/^Another Mac shared/);
    expect(incomingNotice([])).toBeNull();
  });

  it("says Set it up, to this computer, when no board project has the repo", () => {
    const unplaced = new Set(["aimhuge/weft"]);
    expect(incomingNotice([join({})], unplaced)).toEqual({
      title: "🔐 A project was sent to this computer",
      body: "m5air sent aimhuge/weft to this computer. Open 🔐 to set it up: Weft clones it and brings in its secrets.",
    });
    expect(incomingNotice([join({}), join({ vaultId: "v2" })], unplaced)?.body).toMatch(/^2 projects/);
    expect(incomingNotice([join({ from: { device: "", person: "" } })], unplaced)?.body).toMatch(/^Another computer sent/);
    // One of them is on the board: the Accept words.
    expect(incomingNotice([join({}), join({ repo: "a/b", vaultId: "v2" })], unplaced)?.title).toBe("🔐 A vault was sent to this Mac");
  });
});

describe("createIncoming", () => {
  it("skips a vault this Mac already opened (its .shared.json is there)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "incoming-"));
    fs.writeFileSync(path.join(dir, `${hashOf("github:aimhuge/weft")}.shared.json`), JSON.stringify({ orgId: "o1", vaultId: "v1", repo: "aimhuge/weft", keyVersion: 1 }));
    const notifyUser = vi.fn();
    const incoming = createIncoming({ dir, notifyUser, onChange: vi.fn(), lookup: () => Promise.resolve({ joins: new Map() }) });
    expect(incoming.check({ joins: joins(join({})) })).toBe(false);
    expect(incoming.check({ joins: joins(join({ repo: "aimhuge/other", vaultId: "v2" })) })).toBe(true);
    expect(notifyUser).toHaveBeenCalledTimes(1);
  });

  it("watches vault_grants once and, on an insert for this Mac, notifies and reloads the board", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "incoming-"));
    let fire: () => void = () => undefined;
    const channel = { on: vi.fn((_e: string, _f: unknown, cb: () => void) => { if ((_f as { table: string }).table === "vault_grants") fire = cb; return channel; }), subscribe: vi.fn(() => channel) };
    const supabase = { channel: vi.fn(() => channel), removeChannel: vi.fn() };
    const notifyUser = vi.fn();
    const onChange = vi.fn();
    const lookup = vi.fn(() => Promise.resolve({ joins: joins(join({})) }));
    const incoming = createIncoming({ dir, accountClient: { supabase, signedIn: () => true }, notifyUser, onChange, lookup });
    incoming.watch();
    incoming.watch();
    expect(supabase.channel).toHaveBeenCalledTimes(1);
    expect(channel.on).toHaveBeenCalledWith("postgres_changes", { event: "INSERT", schema: "public", table: "vault_grants" }, expect.any(Function));
    fire();
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledWith(""));
    expect(notifyUser).toHaveBeenCalledTimes(1);
    incoming.close();
    expect(supabase.removeChannel).toHaveBeenCalledWith(channel);
  });

  it("words it Set it up for a repo the last overview had no project for", () => {
    const notifyUser = vi.fn();
    const incoming = createIncoming({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "incoming-")), notifyUser, onChange: vi.fn(), lookup: vi.fn(), placed: () => new Set(["a/b"]) });
    incoming.check({ joins: joins(join({})) });
    expect((notifyUser.mock.calls[0]?.[0] as { title: string }).title).toBe("🔐 A project was sent to this computer");
  });

  it("doesn't watch signed out", () => {
    const supabase = { channel: vi.fn() };
    createIncoming({ dir: os.tmpdir(), accountClient: { supabase, signedIn: () => false }, notifyUser: vi.fn(), onChange: vi.fn(), lookup: vi.fn() }).watch();
    expect(supabase.channel).not.toHaveBeenCalled();
  });
});
