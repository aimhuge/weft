import { describe, expect, it } from "vitest";
import { JOIN_HINTS, receivedText, sentText, type VaultJoin } from "./vault-shared";

const join: VaultJoin = { vaultId: "v1", orgId: "o1", repo: "aimhuge/weft", state: "granted", fingerprint: "f" };

describe("sentText", () => {
  it("names who got it and who didn't", () => {
    expect(sentText({ sent: ["Mac mini"], failed: [] })).toBe("Sent to Mac mini: accept it there.");
    expect(sentText({ sent: [], failed: [{ name: "MacBook", error: "That Mac has been removed." }] })).toBe("MacBook: That Mac has been removed.");
    expect(sentText({ sent: [], failed: [] })).toBeNull();
    expect(sentText({ denied: true })).toBeNull();
  });
});

describe("receivedText", () => {
  it("names the sending Mac, then its person, then an admin", () => {
    expect(receivedText({ ...join, from: { device: "m5air", person: "Alex" } })).toBe("m5air shared aimhuge/weft with this Mac");
    expect(receivedText({ ...join, from: { device: "", person: "Alex" } })).toBe("Alex shared aimhuge/weft with this Mac");
    expect(receivedText(join)).toBe("An admin approved this Mac");
  });
});

it("points a Mac with nothing shared at Send to… on the other Mac", () => {
  expect(JOIN_HINTS.none).toMatch(/send it to this Mac/);
});
