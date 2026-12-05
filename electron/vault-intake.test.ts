import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { cleanBlanks, intakeVault as untyped } from "./vault-intake.cjs";
import { intakeTeam } from "./vault-intake-team.cjs";

// electron/vault-intake.cjs: the 🔐 side of the project intake, against a fake vault. Only the .env file's
// presence is real (findEnvFiles reads the folder); what the vault's scan says about it is the fake's.

type Row = { file: string; name: string; environment: string; status: string; ticked: boolean };
type File = { file: string; tracked?: boolean; namesOnly?: boolean; elsewhere?: boolean };

function folder(withEnv: boolean) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "weft-vault-intake-"));
  if (withEnv) fs.writeFileSync(path.join(dir, ".env.local"), "");
  return dir;
}

function fakeVault({ files = [], rows = [], names = [] }: { files?: File[]; rows?: Row[]; names?: string[] } = {}) {
  return {
    scan: vi.fn(() => Promise.resolve({ files, rows })),
    importPicks: vi.fn(() => Promise.resolve()),
    names: vi.fn(() => Promise.resolve({ secrets: names.map((name) => ({ name, environment: "development" })) })),
    addBlanks: vi.fn(() => Promise.resolve()),
    notify: vi.fn(),
  };
}

// The .cjs defaults its options to [], which TypeScript reads as never[].
type Blank = { name: string; source: string; hint?: string };
const intakeVault = untyped as (vault: unknown, folder: string, opts?: { blanks?: Blank[]; skip?: string[] }) => ReturnType<typeof untyped>;

const row = (name: string, status = "new", over: Partial<Row> = {}): Row => ({ file: ".env.local", name, environment: "development", status, ticked: true, ...over });

describe("intakeVault", () => {
  it("refreshes the shared vault before scanning or importing from files", async () => {
    const base = fakeVault({ names: ["TEAM_KEY"] });
    const store = { isShared: () => true, pull: vi.fn().mockResolvedValue({}) };
    const vault = { ...base, team: () => intakeTeam({ id: "github:org/repo", store, publicKey: "" }) };
    const result = await intakeVault(vault, folder(true), { blanks: [{ name: "TEAM_KEY", source: "code" }] });
    expect(store.pull).toHaveBeenCalledBefore(base.scan);
    expect(result.blanked).toEqual([]);
    expect(vault.addBlanks).not.toHaveBeenCalled();
  });

  it("discovers team-held names even after a prior blank was offered, keeping production-only values out of development", async () => {
    const vault = {
      ...fakeVault(),
      team: vi.fn().mockResolvedValue({ join: { repo: "org/app" }, held: ["SHARED"] }),
      names: vi.fn().mockResolvedValue({ secrets: [{ name: "ENV_KEY", environment: "production" }] }),
    };
    const result = await intakeVault(vault, folder(false), {
      blanks: ["SHARED", "ENV_KEY"].map((name) => ({ name, source: "code" })),
      skip: ["blank\nSHARED"],
    });
    expect(result).toMatchObject({ team: { names: ["SHARED"] }, blanked: ["ENV_KEY"] });
  });

  it("queries accessible development row metadata and filters out server blanks", async () => {
    const meta = {
      eq: vi.fn().mockReturnThis(),
      then: (done: (r: unknown) => void) => done({ data: [{ name: "SHARED", is_blank: false }, { name: "EMPTY", is_blank: true }] }),
    };
    const select = vi.fn().mockReturnValue(meta);
    const db = {
      from: (table: string) => table === "vault_secrets" ? { select } : {
        select: () => ({ data: table === "vaults" ? [{ id: "v", repo: "org/app", org_id: "o" }] : [], eq: () => ({ data: [] }) }),
      },
      rpc: () => ({ data: [] }),
    };
    const result = await intakeTeam({ id: "github:org/app", store: null, accountClient: { supabase: db }, publicKey: Buffer.alloc(32).toString("base64") });
    expect(result.held).toEqual(["SHARED"]);
    expect(select).toHaveBeenCalledWith("name, is_blank");
    expect(meta.eq.mock.calls).toEqual([["vault_id", "v"], ["environment", "development"]]);
  });

  it("never takes in a file found beside the project, and leaves its names to become blanks", async () => {
    const away = "../app-build/.env.local";
    const vault = fakeVault({ files: [{ file: ".env.local" }, { file: away, elsewhere: true }], rows: [row("OWN"), row("KEY", "new", { file: away })] });
    const result = await intakeVault(vault, folder(true), { blanks: [{ name: "KEY", source: "lib/x.ts" }] });
    expect(vault.importPicks).toHaveBeenCalledWith(expect.any(String), [{ file: ".env.local", name: "OWN" }]);
    expect((result.imported as { name: string }[]).map((r) => r.name)).toEqual(["OWN"]);
    expect(result.blanked).toEqual(["KEY"]);
  });

  it("does nothing in a folder with no .env file and no blanks", async () => {
    const vault = fakeVault();
    expect(await intakeVault(vault, folder(false))).toEqual({ imported: [], blanked: [], tracked: [], keys: [] });
    expect(vault.scan).not.toHaveBeenCalled();
  });

  it("imports the ticked new rows, never a differing or unticked one, and tells the board", async () => {
    const vault = fakeVault({
      files: [{ file: ".env.local" }],
      rows: [row("A_KEY"), row("B_KEY", "differs"), row("C_KEY", "new", { ticked: false }), row("D_KEY", "same")],
    });
    const result = await intakeVault(vault, folder(true));
    expect(vault.importPicks).toHaveBeenCalledWith(expect.any(String), [{ file: ".env.local", name: "A_KEY" }]);
    expect(result.imported).toEqual([{ file: ".env.local", name: "A_KEY", environment: "development" }]);
    expect(result.keys).toEqual(["env\n.env.local\nA_KEY\ndevelopment"]);
    expect(vault.notify).toHaveBeenCalledTimes(1);
  });

  it("never imports from a file git tracks, and says which file to rotate", async () => {
    const vault = fakeVault({ files: [{ file: ".env.local", tracked: true }], rows: [row("A_KEY"), row("B_KEY")] });
    const result = await intakeVault(vault, folder(true));
    expect(vault.importPicks).not.toHaveBeenCalled();
    expect(result).toMatchObject({ imported: [], tracked: [".env.local"], keys: [] });
    expect(vault.notify).not.toHaveBeenCalled();
  });

  it("imports from a tracked .env.example's names-only file as usual", async () => {
    const vault = fakeVault({ files: [{ file: ".env.example", tracked: true, namesOnly: true }], rows: [row("A_KEY", "new", { file: ".env.example" })] });
    const result = await intakeVault(vault, folder(true));
    expect(result.imported).toEqual([{ file: ".env.example", name: "A_KEY", environment: "development" }]);
    expect(result.tracked).toEqual([]);
  });

  it("skips what an earlier intake offered", async () => {
    const vault = fakeVault({ files: [{ file: ".env.local" }], rows: [row("A_KEY")] });
    const result = await intakeVault(vault, folder(true), {
      blanks: [{ name: "B_KEY", source: "your code" }],
      skip: ["env\n.env.local\nA_KEY\ndevelopment", "blank\nB_KEY"],
    });
    expect(vault.importPicks).not.toHaveBeenCalled();
    expect(vault.addBlanks).not.toHaveBeenCalled();
    expect(result.keys).toEqual([]);
  });

  it("adds blanks grouped by source and hint, once a name, never for a name the vault or a file holds", async () => {
    const vault = fakeVault({ files: [{ file: ".env.local" }], rows: [row("IN_FILE", "same"), row("MISSING", "missing")], names: ["IN_VAULT"] });
    const result = await intakeVault(vault, folder(true), {
      blanks: [
        { name: "STRIPE_KEY", source: "your code", hint: "Stripe" },
        { name: "STRIPE_SECRET", source: "your code", hint: "Stripe" },
        { name: "STRIPE_KEY", source: "your code", hint: "Stripe" },
        { name: "OTHER_TOKEN", source: ".env.example" },
        { name: "IN_VAULT", source: "your code" },
        { name: "IN_FILE", source: "your code" },
        { name: "MISSING", source: "your code" },
      ],
    });
    expect(vault.addBlanks.mock.calls).toEqual([
      [expect.any(String), ["STRIPE_KEY", "STRIPE_SECRET"], ["development"], { source: "your code", hint: "Stripe" }],
      [expect.any(String), ["OTHER_TOKEN"], ["development"], { source: ".env.example", hint: undefined }],
      [expect.any(String), ["MISSING"], ["development"], { source: "your code", hint: undefined }],
    ]);
    expect(result.blanked).toEqual(["STRIPE_KEY", "STRIPE_SECRET", "OTHER_TOKEN", "MISSING"]);
    expect(result.keys).toContain("blank\nMISSING");
  });

  it("adds blanks in a folder with no .env file, without scanning it", async () => {
    const vault = fakeVault();
    const result = await intakeVault(vault, folder(false), { blanks: [{ name: "A_KEY", source: "your code" }] });
    expect(vault.scan).not.toHaveBeenCalled();
    expect(result.blanked).toEqual(["A_KEY"]);
    expect(vault.notify).not.toHaveBeenCalled();
  });
});

describe("cleanBlanks", () => {
  it("keeps valid names, cuts hints and sources to size and caps the list", () => {
    const blanks = cleanBlanks([
      { name: "GOOD_KEY", hint: "h".repeat(500), source: "s".repeat(80) },
      { name: "bad name" },
      null,
      { name: 7 },
      { name: "NO_SOURCE", hint: 3 },
    ]);
    expect(blanks).toEqual([
      { name: "GOOD_KEY", hint: "h".repeat(400), source: "s".repeat(60) },
      { name: "NO_SOURCE", hint: undefined, source: "the intake" },
    ]);
    expect(cleanBlanks("x")).toEqual([]);
    expect(cleanBlanks(Array.from({ length: 30 }, (_, i) => ({ name: `K${i}` })))).toHaveLength(25);
  });
});
