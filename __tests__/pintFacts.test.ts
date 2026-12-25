import { describe, it, expect } from "vitest";

import {
  pintFactStats,
  hasFactData,
  faqItems,
  type PricedPubLike,
} from "@/lib/pintFacts";

const evidence = { priceSource: "Pub menu", priceObservedAt: "2026-01-01" };

const HACKNEY: PricedPubLike[] = [
  { ...evidence, name: "The Cheap One", cheapestPrice: 5.0 },
  { ...evidence, name: "The Middle", cheapestPrice: 6.0 },
  { ...evidence, name: "The Dear One", cheapestPrice: 7.0 },
  { ...evidence, name: "No Price Yet", cheapestPrice: null },
];

describe("pintFactStats", () => {
  it("computes average/min/max/count over per-pub cheapest pints", () => {
    const stats = pintFactStats(HACKNEY, "Hackney", "hackney");
    expect(stats.pubCount).toBe(3); // three priced pubs
    expect(stats.totalPubCount).toBe(4); // incl. the price-less one
    expect(stats.averageGbp).toBe(6.0); // (5 + 6 + 7) / 3
    expect(stats.minGbp).toBe(5.0);
    expect(stats.minPubName).toBe("The Cheap One");
    expect(stats.maxGbp).toBe(7.0);
    expect(stats.maxPubName).toBe("The Dear One");
  });

  it("returns null figures when no pub carries a price", () => {
    const stats = pintFactStats(
      [{ ...evidence, name: "Unpriced", cheapestPrice: null }],
      "Empty",
      "empty",
    );
    expect(stats.pubCount).toBe(0);
    expect(stats.totalPubCount).toBe(1);
    expect(stats.averageGbp).toBeNull();
    expect(stats.minGbp).toBeNull();
    expect(stats.minPubName).toBeNull();
    expect(hasFactData(stats)).toBe(false);
  });

  it("keeps the worked average's unknown row and each alphabetical extreme's own evidence", () => {
    const row = (name: string, price: number, day: string): PricedPubLike => ({
      name, cheapestPrice: price, prices: [{ price_gbp: price,
        pint_name: `${name} lager`, measure: "pint", pub_url: `https://${name}.example/menu`, scraped_at_values: day }],
    });
    const pubs: PricedPubLike[] = [row("ZebraLow", 4, "2026-10-02"), row("AppleLow", 4, "2026-07-03"),
      row("ZebraHigh", 7, "2026-07-03"), row("AppleHigh", 7, "2026-10-02"),
      { name: "Unknown", cheapestPrice: 9 },
      { name: "Half", cheapestPrice: 1, measure: "half-pint" },
      { name: "Bottle", cheapestPrice: 20, cheapestPint: "BOTTLED BEER" },
      { name: "Unpriced", cheapestPrice: null }];
    const stats = pintFactStats(pubs, "Test", "test");
    expect(stats).toMatchObject({ averageGbp: 6.2, pubCount: 5, totalPubCount: 8,
      publisherCount: 4, undatedCount: 1, minPubName: "AppleLow", maxPubName: "AppleHigh",
      minEvidence: { priceGbp: 4, publisher: { url: "https://AppleLow.example/menu" }, observedOn: "2026-07-03" },
      maxEvidence: { priceGbp: 7, publisher: { url: "https://AppleHigh.example/menu" }, observedOn: "2026-10-02" } });
    expect(pintFactStats([...pubs].reverse(), "Test", "test")).toEqual(stats);
  });
});

describe("faqItems", () => {
  const opts = {
    monthYear: "July 2026",
    year: "2026",
    observedDate: "16 July 2026",
  };

  it("answers the three core questions from data", () => {
    const stats = pintFactStats(HACKNEY, "Hackney", "hackney");
    const items = faqItems(stats, opts);
    const questions = items.map((i) => i.question);
    expect(questions).toContain("What is the cheapest pint in Hackney?");
    expect(questions).toContain("How much is a pint in Hackney in 2026?");
    expect(questions).toContain("How many pubs does Hackney have on PUBMAXX?");
    // Cheapest answer cites the pub + price.
    const cheapest = items.find((i) => i.question.startsWith("What is the cheapest"));
    expect(cheapest?.answer).toContain("£5.00 at The Cheap One");
  });
});
