// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import SocialLondonEmpty from "@/app/social/SocialLondonEmpty";
import { buildSocialAlternatives } from "@/lib/socialAlternatives";
import { parseUkPriceBundleRows } from "@/lib/ukPriceBundle";
import { groupVenuePrices, type VenuePrice } from "@/lib/venues";

const rows = parseUkPriceBundleRows(JSON.parse(readFileSync(
  join(process.cwd(), "public/data/uk_prices/rows.json"), "utf8",
)));
const NOW = Date.parse("2026-11-07T12:00:00Z");
const LORE = {
  id: "venue-uk-w745483505", name: "Lore of the Land", address: "4 Conway Street, W1T 6BB",
  latitude: 51.5220874, longitude: -0.1395832, kind: "pub", prices: [],
} satisfies Parameters<typeof buildSocialAlternatives>[0][number];

function pricesSection(venue: Parameters<typeof buildSocialAlternatives>[0][number]) {
  const alternatives = buildSocialAlternatives([venue], [], NOW, rows);
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(createElement(SocialLondonEmpty, { alternatives }));
  return { alternatives, section: host.querySelector("section[aria-labelledby='social-empty-prices']") };
}

describe("Social first view dated pints", () => {
  it("includes newer attributed pint observations from the published venue data", () => {
    const venueRows = JSON.parse(readFileSync(join(process.cwd(), "public/data/pint_prices_app_dataset.json"), "utf8")) as VenuePrice[];
    const venues = groupVenuePrices(venueRows);
    const answer = buildSocialAlternatives(venues, [], Date.parse("2026-11-15T12:00:00Z"), rows);
    expect(answer.prices[0]?.observedOn).toBe("2026-11-09");
    expect(answer.prices[0]?.publisher.label).toBe("Pint Prices");
  });
});

describe("Social empty-state pint prices from the published price bundle", () => {
  it("keeps a pub's wine list out while showing its unrecorded beer serving", () => {
    expect(rows.some((row) => row.venueId === LORE.id && row.category === "wine")).toBe(true);
    const { alternatives, section } = pricesSection(LORE);
    expect(alternatives).toMatchObject({ priceRead: "ready", prices: [{ drink: "Pint", serving: "pint", priceGbp: 6.5 }] });
    expect(section?.querySelector(".socialAlternativeMeta")?.textContent).toBe("Pint · £6.50");
  });
});
