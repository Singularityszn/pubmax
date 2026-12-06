import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import DrinkBrandLandingContent from "@/components/drinks/DrinkBrandLandingContent";
import TonightCheapPints from "@/app/tonight/TonightCheapPints";
import { buildDrinkBrandLanding } from "@/lib/drinkBrandLanding";
import { oldestPintRead } from "@/lib/drinks";
import { nearPriceTrustObservedAt, resolveNearPriceTrust } from "@/lib/nearPriceTrust";
import { factBlockSentences, faqItems, pintFactStats } from "@/lib/pintFacts";
import type { Venue, VenuePrice } from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

// A price is dated by the read of its own row. The 2 October re-collection did
// not re-read every row, and a row last read in July says July, never the
// dataset's collection day.

const JULY = "2026-07-03T11:15:56.000Z";
const OCTOBER = "2026-10-02T11:48:33.000Z";

function priceRow(id: string, price: number, read: string | undefined): VenuePrice {
  return {
    app_price_id: id,
    pub_name: id,
    pint_name: "GUINNESS",
    price_gbp: price,
    price_text: `£${price.toFixed(2)}`,
    pub_url: "https://www.pint-prices.com/pub/x",
    ...(read === undefined ? {} : { scraped_at_values: read }),
  } as VenuePrice;
}

function venue(id: string, price: number, read: string | undefined): Venue {
  return {
    id,
    name: `The ${id}`,
    primaryBorough: "Camden",
    cheapestPrice: price,
    prices: [priceRow(id, price, read)],
  } as Venue;
}

describe("a price is dated by its own row's read", () => {
  it("takes the oldest read of the prices it prints, and no day when one records none", () => {
    expect(oldestPintRead([OCTOBER, JULY])).toBe(JULY);
    expect(oldestPintRead([OCTOBER, null])).toBeNull();
    expect(oldestPintRead([])).toBeNull();
  });

  it("retains the oldest brand price read internally without displaying it", () => {
    const venues = Array.from({ length: 24 }, (_, index) =>
      venue(`pub-${String(index).padStart(2, "0")}`, 5 + index / 10, index === 3 ? JULY : OCTOBER),
    );
    const landing = buildDrinkBrandLanding("guinness", venues);
    expect(landing?.collectedAt).toBe(JULY);
    const html = renderToStaticMarkup(
      createElement(DrinkBrandLandingContent, { landing: landing!, mapSelectableVenueIds: null }),
    );
    expect(html).toContain("£5.00");
    expect(html).not.toContain("3 July 2026");
    expect(html).not.toContain("2 October 2026");
  });

  it("shows quiet-night pint figures without their read dates", () => {
    const html = renderToStaticMarkup(
      createElement(TonightCheapPints, {
        rows: [
          { venueId: "a", name: "A", borough: "Camden", priceGbp: 4, chain: null, observedAt: OCTOBER },
          { venueId: "b", name: "B", borough: "Camden", priceGbp: 4.2, chain: null, observedAt: JULY },
        ],
      }),
    );
    expect(html).toContain("£4.00");
    expect(html).toContain("£4.20");
    expect(html).not.toContain("3 July 2026");
    expect(html).not.toContain("2 October 2026");
  });

  it("dates a borough's cheapest pint by that pint's own read and still names an undated one", () => {
    const stats = pintFactStats([venue("cheap", 3.5, JULY), venue("dear", 7, OCTOBER)], "Camden", "camden");
    const [cheapest] = faqItems(stats, { monthYear: "October 2026", year: "2026" });
    expect(defined(cheapest).answer).toBe(
      "The cheapest tracked pint in Camden is £3.50 at The cheap. Guinness (Serving size not recorded).",
    );
    const unread = faqItems(
      pintFactStats([venue("cheap", 3.5, undefined)], "Camden", "camden"),
      { monthYear: "October 2026", year: "2026" },
    );
    expect(unread.find((item) => item.question === "What is the cheapest pint in Camden?")?.answer).toBe(
      "The cheapest tracked pint in Camden is £3.50 at The cheap. Guinness (Serving size not recorded).",
    );
  });

  it("dates a borough's average by the reads it averages, never by the list's refresh", () => {
    const opts = { monthYear: "October 2026", year: "2026", observedDate: "2 October 2026" };
    const mixed = pintFactStats([venue("cheap", 4, JULY), venue("dear", 6, OCTOBER)], "Camden", "camden");
    const [average] = factBlockSentences(mixed);
    expect(average).toBe(
      "The average pint in Camden costs £5.00 across 2 tracked pubs.",
    );
    const answer = faqItems(mixed, opts).find((item) => item.question.startsWith("How much is a pint"));
    expect(defined(answer).answer).toBe(average);

    const july = pintFactStats([venue("a", 4, JULY), venue("b", 6, JULY)], "Camden", "camden");
    expect(factBlockSentences(july)[0]).toBe(
      "The average pint in Camden costs £5.00 across 2 tracked pubs.",
    );

    const partly = pintFactStats([venue("a", 4, JULY), venue("b", 6, undefined)], "Camden", "camden");
    expect(factBlockSentences(partly)[0]).toBe(
      "The average pint in Camden costs £5.00 across 2 tracked pubs.",
    );

    const unread = pintFactStats([venue("a", 4, undefined)], "Camden", "camden");
    expect(factBlockSentences(unread)[0]).toBe(
      "The average pint in Camden costs £4.00 across 1 tracked pub.",
    );
  });

  it("carries a near-you price's own read into the accepted venue's provenance", () => {
    const item = resolveNearPriceTrust(venue("near", 4, JULY));
    expect(item?.observedAt).toBe(JULY);
    expect(nearPriceTrustObservedAt(item ? [item] : [], "near")).toBe(JULY);
    expect(nearPriceTrustObservedAt([], "near")).toBeNull();
  });
});
