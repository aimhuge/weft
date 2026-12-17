import { describe, expect, it } from "vitest";
import { searchCrons } from "./cron-search";
import type { Cron } from "./cron-types";

const cron = (o: Partial<Cron>) => ({ id: "x", name: "n", prompt: "", cwd: "/a", expr: "0 9 * * *", ...o }) as Cron;

describe("searchCrons", () => {
  const list = [cron({ id: "1", name: "Nightly backup", prompt: "run the backup" }), cron({ id: "2", name: "Digest", cwd: "/dev/mail" })];
  it("returns the list for a blank query", () => expect(searchCrons(list, "  ")).toBe(list));
  it("matches name, prompt and folder words in any order", () => {
    expect(searchCrons(list, "backup nightly").map((c) => c.id)).toEqual(["1"]);
    expect(searchCrons(list, "MAIL").map((c) => c.id)).toEqual(["2"]);
  });
  it("matches the source thread's title", () => {
    expect(searchCrons(list, "release", (c) => (c.id === "2" ? "Release notes" : undefined)).map((c) => c.id)).toEqual(["2"]);
  });
});
