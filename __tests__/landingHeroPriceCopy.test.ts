import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));

import LandingHero from "@/components/landing/LandingHero";
import { POUR_LANES } from "@/lib/landingPourData";

describe("the landing hero leaves the pint choice to the visitor", () => {
  const document = new JSDOM(renderToStaticMarkup(
    createElement(LandingHero, { socialFriendsLaunchEnabled: true }),
  )).window.document;
  const hero = document.querySelector(".lpHero");

  it("shows no automatic pub or pint price", () => {
    expect(hero).not.toBeNull();
    expect(hero?.textContent).not.toMatch(/£\d/);
  });

  it("renders the desktop hero in server markup for CSS to select before hydration", () => {
    expect(document.querySelector(".dpHero")).not.toBeNull();
  });

  it("keeps the Plan and map doors in the hero", () => {
    expect(hero?.querySelector(".screenPrimary a")?.getAttribute("href")).toBe("/plan");
    expect(hero?.querySelector('.screenSecondary a[href="/map"]')?.textContent).toBe("Open the map");
    expect(hero?.querySelector('.screenSecondary a[href="/near?locate=1"]')?.textContent)
      .toBe("Cheapest pints near me");
  });

  it("names the recent price cohort and the latest prices within budget", () => {
    const beer = { ...POUR_LANES[0]!, priceHistogram: { 400: 2, 600: 1 } };
    const rendered = new JSDOM(renderToStaticMarkup(
      createElement(LandingHero, { pourLanes: [beer], socialFriendsLaunchEnabled: true }),
    )).window.document;
    expect(rendered.querySelector(".dpBudgetAnswer")?.textContent).toContain(
      "Of 3 pubs with a listed pint price checked in the past 12 months, 2 have their latest price at £5.00 or less.",
    );
  });
});
