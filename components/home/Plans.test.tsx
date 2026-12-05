// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import "../test-utils";
import { appShareLabel, catalog, TEAM_SEAT_CENTS } from "@/lib/billing/plans";
import { SENDS_HOME } from "@/lib/home-sends-home";
import Plans from "./Plans";

// components/home/Plans.tsx: the home page's pricing section. The point of these tests is that the page
// prices itself off the catalog — so a price change in lib/billing/plans.ts moves the page, and nothing here
// can quietly go stale against the plan the app actually charges.

describe("Plans", () => {
  it("draws all three plans in the catalog, in order", () => {
    const { container } = render(<Plans />);
    const names = Array.from(container.querySelectorAll(".wz-planName")).map((n) => n.textContent);
    // Open Source and Education are granted, not sold: they're in the access row under the cards, not cards of their own.
    expect(names).toEqual(catalog.order.filter((id) => id !== "oss" && id !== "edu").map((id) => catalog.get(id).name));
    expect(names).toEqual(["Free", "Pro", "Team"]);
  });

  it("reads each price from the catalog rather than typing it", () => {
    const { container } = render(<Plans />);
    const amounts = Array.from(container.querySelectorAll(".wz-planAmount")).map((n) => n.textContent);
    // Free reads as "Free" rather than "$0"; the paid ones are the catalog's monthly price in dollars.
    expect(amounts[0]).toBe("Free");
    expect(amounts[1]).toBe(`$${catalog.priceCents("pro", "monthly") / 100}`);
    expect(amounts[2]).toBe(`$${TEAM_SEAT_CENTS / 100}`);
  });

  it("prices Team per seat and Pro per workspace", () => {
    const { container } = render(<Plans />);
    const cadences = Array.from(container.querySelectorAll(".wz-planCadence")).map((n) => n.textContent);
    expect(cadences[1]).toBe("/month");
    expect(cadences[2]).toBe("per seat / month");
  });

  it("says teams start on Pro, in Pro's own feature list", () => {
    // The promise the page makes is the gate the code enforces (lib/billing/plan-gate.ts).
    render(<Plans />);
    expect(screen.getByText("Invite your team into the workspace")).toBeTruthy();
  });

  it("marks Pro as the featured plan", () => {
    const { container } = render(<Plans />);
    expect(container.querySelectorAll(".wz-planFeatured")).toHaveLength(1);
    expect(container.querySelector(".wz-planFeatured .wz-planName")?.textContent).toBe("Pro");
  });

  it("draws a feature list per plan", () => {
    const { container } = render(<Plans />);
    const lists = container.querySelectorAll(".wz-planFeatures");
    expect(lists).toHaveLength(3);
    for (const list of lists) {
      expect(list.querySelectorAll("li").length).toBeGreaterThan(0);
    }
  });

  it("lists the BlastCP tier each plan includes, and who on it gets it", () => {
    const { container } = render(<Plans />);
    const lists = Array.from(container.querySelectorAll(".wz-planFeatures")).map((l) =>
      Array.from(l.querySelectorAll("li")).map((li) => li.textContent),
    );
    expect(lists).toHaveLength(3);
    expect(lists[0]).toContain("BlastCP Free: 1 brand, 3 channels, 30 posts a month");
    expect(lists[0]).toContain("$0.50 of BlastCP AI generation, once");
    expect(lists[1]).toContain("BlastCP Creator for the owner: 1 brand, every channel, unlimited posts");
    expect(lists[2]).toContain("BlastCP Creator for every seat: 1 brand, every channel, unlimited posts");
    for (const list of lists.slice(1)) {
      expect(list).toContain("$3 a month of BlastCP AI generation");
      // The closing "Everything in …" stays last, after the BlastCP lines.
      expect(list.at(-1)).toMatch(/^Everything in /);
    }
  });

  it("links Pro and Team through /billing to Checkout, and Free to the download", () => {
    const { container } = render(<Plans download={{ label: "Download for Mac", href: "https://example.com/weft.dmg" }} />);
    const ctas = Array.from(container.querySelectorAll<HTMLAnchorElement>(".wz-planCta")).map((a) => [a.textContent, a.getAttribute("href")]);
    expect(ctas).toEqual([
      ["Download for Mac", "https://example.com/weft.dmg"],
      ["Get Pro", "/billing?plan=pro"],
      ["Get Team", "/billing?plan=team"],
    ]);
    // The featured card's button is the clay one, and each click is counted.
    expect(container.querySelector(".wz-planFeatured .wz-planCta")?.classList.contains("wz-planCtaFeatured")).toBe(true);
    expect(container.querySelector('.wz-planCta[href="/billing?plan=team"]')?.getAttribute("data-track")).toBe("plan_clicked");
  });

  it("leaves Free without a button when the page has no download", () => {
    const { container } = render(<Plans />);
    expect(container.querySelectorAll(".wz-planCta")).toHaveLength(2);
  });

  it("shows each plan’s sharing capacity without promoting provider allowances", () => {
    const { container } = render(<Plans />);
    for (const plan of ["free", "pro", "team"]) {
      expect(screen.getByText(appShareLabel(plan))).toBeTruthy();
    }
    expect(container.querySelector(".wz-planGrid")?.textContent).not.toMatch(/puku|tokens|allowance/i);
  });

  it("asks for Cloud Workers requests under the plans, with no coming-soon plans", () => {
    const { container } = render(<Plans />);
    expect(container.querySelector("#wz-cloud form")?.getAttribute("action")).toBe("/api/cloud-workers/request");
    expect(container.querySelector("#wz-access")).toBeNull();
  });

  it("is anchored at #plans and says the license honestly, not \"open source\"", () => {
    const { container } = render(<Plans />);
    expect(container.querySelector("section#plans")).toBeTruthy();
    const note = container.querySelector(".wz-planNote")?.textContent ?? "";
    expect(note).toContain("under FSL");
    expect(note).not.toMatch(/open source/i);
  });

  it("ends with what Weft sends home, linking the privacy policy", () => {
    const { container } = render(<Plans />);
    expect(screen.getByRole("heading", { name: SENDS_HOME.title })).toBeTruthy();
    expect(container.querySelectorAll(".wz-sendsHomeList li")).toHaveLength(SENDS_HOME.items.length);
    expect(container.querySelector(".wz-sendsHomeLink")?.getAttribute("href")).toBe("/privacy");
  });
});
