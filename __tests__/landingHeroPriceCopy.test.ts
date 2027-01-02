import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn() }) }));

import LandingHero from "@/components/landing/LandingHero";
import { POUR_LANES } from "@/lib/landingPourData";
import { landingNight } from "@/lib/landingNight.server";
import { VESSEL_SPECS } from "@/lib/pourVesselEngine";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import type { SlimVenue } from "@/lib/venuesSlim";
import payload from "@/public/data/venues_slim.json";

const venues = (rowsFromSlimPayload(payload) ?? []) as SlimVenue[];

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
    const summary = "12,345 drink prices and 456 estimates across 789 UK pubs and bars.";
    expect(phone).toContain(summary);
    expect(phone).not.toMatch(/£\d/);
    const button = rendered.querySelector(".dpShowPubs");
    expect(button?.textContent).toBe("Show 2 London pubs");
    expect(button?.getAttribute("href")).toContain("max=5.00");
  });

  it("offers the first real price when no pub is inside the budget", () => {
    const pints = { ...POUR_LANES.find(({ id }) => id === "beer")!, priceHistogram: { 650: 1 },
      rows: [{ id: "beer-0", venueId: "venue-1ya67fi", pricePence: 642, drink: "Bitter", pub: "Town of Ramsgate", borough: "Tower Hamlets" }] };
    const rendered = new JSDOM(renderToStaticMarkup(
      createElement(LandingHero, { pourLanes: [pints], socialFriendsLaunchEnabled: true }),
    )).window.document;
    expect(rendered.querySelector(".dpShowPubs")?.textContent).toBe("Pints from £6.42");
  });

  it("has a glass for every drink", () => {
    expect(VESSEL_SPECS.map(({ id }) => id).sort()).toEqual(POUR_LANES.map(({ id }) => id).sort());
  });

  it("draws the night with every stop on the picture, and none once a stop has closed", () => {
    const night = landingNight(venues);
    expect(night?.walks).toHaveLength(2);
    for (const pub of night?.pubs ?? []) {
      expect(pub.x).toBeGreaterThan(30);
      expect(pub.x).toBeLessThan(70);
    }
    expect(landingNight(venues.filter(({ id }) => id !== night!.pubs[0]!.id))).toBeNull();
  });
});
