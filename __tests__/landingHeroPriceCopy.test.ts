import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));

import LandingHero from "@/components/landing/LandingHero";
import { POUR_LANES } from "@/lib/landingPourData";

describe("the landing hero", () => {
  const document = new JSDOM(renderToStaticMarkup(
    createElement(LandingHero, { socialFriendsLaunchEnabled: true }),
  )).window.document;
  const hero = document.querySelector(".lpHero");

  it("shows no pub or pint price when it was given none", () => {
    expect(hero).not.toBeNull();
    expect(hero?.textContent).not.toMatch(/£\d/);
  });

  it("names the UK price totals and the latest prices within budget", () => {
    const beer = { ...POUR_LANES[0]!, priceHistogram: { 400: 2, 600: 1 } };
    const rendered = new JSDOM(renderToStaticMarkup(
      createElement(LandingHero, { pourLanes: [beer], priceTotals: { listed: 12_345, estimates: 456, venues: 789 }, socialFriendsLaunchEnabled: true }),
    )).window.document;
    const phone = rendered.querySelector(".lpHero")?.textContent;
    const summary = "12,345 listed drink prices and 456 estimates across 789 UK venues.";
    expect(phone).toContain(summary);
    expect(rendered.querySelector(".dpPriceTotals")?.textContent).toBe(summary);
    expect(phone).not.toMatch(/£\d/);
    const answer = rendered.querySelector(".dpBudgetAnswer");
    expect(answer?.querySelector("strong")?.textContent).toBe("2 London pubs at £5.00 or less");
    expect(answer?.textContent).toContain("Latest listed pint price at each of 3 pubs checked in the past 12 months.");
  });
});
