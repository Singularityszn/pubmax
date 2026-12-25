import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";

import VenuePriceStory from "@/components/map/VenuePriceStory";
import {
  computeVenuePriceStory,
  type VenuePriceStoryDrop,
} from "@/lib/thenVsNow";
import { groupVenuePrices, type Venue, type VenuePrice } from "@/lib/venues";
import type { Provenance } from "@/lib/curation";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-10-15T12:00:00.000Z");

// Each fixture provides the selected price and the evidence relevant to that
// scenario, without unrelated map and amenity fields.
function v(
  over: Partial<Venue> & { id: string; name: string; cheapestPrice: number | null },
): Venue {
  return {
    primaryBorough: "",
    visibleBoroughs: [],
    cheapestPint: "",
    curation: {},
    ...over,
  } as Venue;
}

function drop(
  over: Partial<VenuePriceStoryDrop> & { venueId: string; provenance: Provenance },
): VenuePriceStoryDrop {
  return {
    priceGbp: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    era: "",
    handle: "someone",
    ...over,
  };
}

function listedVenue(row: Partial<VenuePrice> = {}): Venue {
  return v({
    id: "v1", name: "The Anchor", cheapestPrice: 4,
    prices: [{
      pint_name: "Guinness", measure: "pint", price_gbp: 4,
      pub_url: "https://pint-prices.com/pub/anchor", scraped_at_values: "2026-10-02T12:00:00Z",
      ...row,
    } as VenuePrice],
  });
}

function pricedReport(over: Partial<VenuePriceStoryDrop> = {}): VenuePriceStoryDrop {
  return drop({
    venueId: "v1", priceGbp: 5, drink: "Guinness", measure: "pint", provenance: "contributor",
    handle: "@reporter", createdAt: "2026-10-14T12:00:00Z", ...over,
  });
}

describe("a selected drink's price story", () => {
  const flatWhite = {
    venueId: "v1", category: "coffee", categoryLabel: "Coffee", priceGbp: 2.2, source: "listed-menu",
    drinkLabel: "Flat White", servingSize: null, observedAt: "2026-10-01T12:00:00Z",
  } as const;
  const tea = {
    venueId: "v1", category: "soft-drink", categoryLabel: "Soft drinks", priceGbp: 1.49, source: "listed-menu",
    drinkLabel: "Tea - free refills", servingSize: "Cup", observedAt: "2026-10-01T12:00:00Z",
  } as const;
  type Listed = typeof flatWhite | typeof tea;
  const story = (price: Listed | null, drops: VenuePriceStoryDrop[] = []) => renderToStaticMarkup(createElement(VenuePriceStory, {
    venue: listedVenue(), drops, onPriceChanged: () => {},
    lens: { category: price?.category ?? "coffee", price, status: "ready" },
  }));

  it("shows an exact logged pint without a listed price or a fabricated change", () => {
    const markup = renderToStaticMarkup(createElement(VenuePriceStory, {
      venue: listedVenue(), lens: { category: "beer", noun: "Guinness", price: null, status: "ready" },
      drops: [
        pricedReport({ drink: "Guinness 0.0", priceGbp: 3 }),
        pricedReport({ measure: "half", priceGbp: 2 }),
        pricedReport({ drink: "Guinness", priceGbp: 5.25 }),
      ],
    }));
    expect(markup).toContain("£5.25");
    expect(markup).not.toMatch(/£[234]\.00|0\.0|vpsArrow/);
  });

  it("finds a Madrí pint recorded without its accent, keeping variants and halves separate", () => {
    const markup = renderToStaticMarkup(createElement(VenuePriceStory, {
      venue: listedVenue(), lens: { category: "beer", noun: "Madrí", price: null, status: "ready" },
      drops: [
        pricedReport({ drink: "Madrí 0.0", priceGbp: 3 }),
        pricedReport({ drink: "MADRI", measure: "half", priceGbp: 2 }),
        pricedReport({ drink: "Madri", priceGbp: 5.25 }),
      ],
    }));
    expect(markup).toContain("£5.25");
    expect(markup).not.toMatch(/£[234]\.00|0\.0|vpsArrow/);
  });

  it("never puts another drink of the same kind beside it", () => {
    const markup = story(flatWhite, [pricedReport({ priceGbp: 3.1, drink: "Latte", measure: null })]);
    expect(markup).not.toContain("Latte");
    expect(markup).toContain("No earlier price for this drink on record here.");
    const teaOnly = story(tea, [pricedReport({ priceGbp: 3.5, drink: "Coca-Cola", measure: "pint" })]);
    expect(teaOnly).toContain('class="vpsPriceDrink">Tea - free refills, Cup<');
    expect(teaOnly).toContain("No earlier price for this drink on record here.");
    expect(teaOnly).not.toMatch(/Coca-Cola|£3\.50|soft drink/);
  });
});

describe("computeVenuePriceStory", () => {
  it.each(["pending", "failed"] as const)("excludes a %s unsaved price from the venue story", (state) => {
    const saved = pricedReport({ priceGbp: 4.8, createdAt: "2026-10-13T12:00:00Z" });
    const unsaved = {
      ...pricedReport({ priceGbp: 5.3, drink: "Scout test lager" }),
      optimistic: { state, message: "Not saved", canRetry: true, uploadProgress: null, clientRequestId: "local" },
    };
    const story = computeVenuePriceStory(listedVenue(), [saved, unsaved], NOW);
    expect(story.now?.gbp).toBe(4.8);
    expect(story.now?.evidence.drink).toBe("Guinness");
    expect(computeVenuePriceStory(listedVenue(), [unsaved], NOW).now).toBeNull();
    expect(computeVenuePriceStory(listedVenue(), [{ ...unsaved, optimistic: undefined }], NOW).now?.gbp).toBe(5.3);
  });

  it.each([3, 4, 5])("withholds every change claim for a stale £%s Guinness pint report", (priceGbp) => {
    const now = Date.parse("2026-11-07T12:00:00Z");
    const venue = listedVenue({ scraped_at_values: "2026-09-01T12:00:00Z" });
    const report = pricedReport({ priceGbp, createdAt: "2026-09-15T12:00:00Z" });
    const story = computeVenuePriceStory(venue, [report], now);
    expect(story.baseline?.gbp).toBe(4);
    expect(story.now?.gbp).toBe(priceGbp);
    expect(story.now?.isFresh).toBe(false);
    expect(story.deltaGbp).toBeNull();
    expect(story.pct).toBeNull();

    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    try {
      const markup = renderToStaticMarkup(createElement(VenuePriceStory, { venue, drops: [report] }));
      expect(markup).toContain("£4.00");
      expect(markup).toContain(`£${priceGbp.toFixed(2)}`);
      expect(markup).not.toContain("Logged");
      expect(markup).not.toContain("15 September 2026");
      expect(markup).toContain("Price comparison unavailable. These records do not establish a change for the same drink and serving.");
      expect(markup).not.toContain("vpsArrow");
      expect(markup).not.toContain("vpsBars");
      expect(markup).not.toContain("vpsDelta");
      expect(markup).not.toContain("%");
      expect(markup).not.toContain("vs earlier price");
      expect(markup).not.toContain("No change from the earlier price");
      expect(markup).not.toContain("The community price matches");
      expect(markup).not.toContain("community-reported.");
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    { name: "different drink at the same price", report: { drink: "Guinness 0.0", priceGbp: 4 } },
    { name: "half instead of pint", report: { measure: "half" as const } },
    { name: "wine glass instead of pint", report: { measure: "175ml" as const } },
    { name: "different other serving", row: { measure: "330 ml can" }, report: { measure: "other" as const, measureLabel: "500 ml can" } },
    { name: "unnamed other serving", report: { measure: "other" as const, measureLabel: "" } },
    { name: "unknown drink", report: { drink: null } },
    { name: "unknown serving", report: { measure: null } },
    { name: "missing publisher", row: { pub_url: "" }, report: {} },
    { name: "missing read date", row: { scraped_at_values: "" }, report: {} },
    { name: "older report", report: { createdAt: "2026-10-01T12:00:00Z" } },
    { name: "future report", report: { createdAt: "2026-10-16T12:00:00Z" } },
  ])("does not claim a historical change for $name", ({ row, report }) => {
    const story = computeVenuePriceStory(listedVenue(row), [pricedReport(report)], NOW);
    expect(story.deltaGbp).toBeNull();
    expect(story.pct).toBeNull();
    const clock = vi.spyOn(Date, "now").mockReturnValue(NOW);
    try {
      const markup = renderToStaticMarkup(createElement(VenuePriceStory, { venue: listedVenue(row), drops: [pricedReport(report)] }));
      expect(markup).toContain("£4.00");
      expect(markup).not.toMatch(/>Earlier<|>Latest<|vpsBars|vpsDelta/);
    } finally {
      clock.mockRestore();
    }
  });

  it("ignores another venue's reports and keeps public-safe attribution", () => {
    const venue = listedVenue();
    expect(computeVenuePriceStory(venue, [pricedReport({ venueId: "another-pub" })], NOW).now).toBeNull();
    const report = pricedReport({ handle: "a PUBMAXXER" });
    expect(computeVenuePriceStory(venue, [report], NOW).now?.evidence.publisher).toBe("Reported by a PUBMAXXER");
  });

  it.each(["1985", "Old memory", "Family story", "Told since the 1960s"])(
    "keeps the log date but withholds price freshness and movement for %s",
    (era) => {
      const venue = listedVenue();
      const report = pricedReport({ era });
      const story = computeVenuePriceStory(venue, [report], NOW);
      expect(story.now?.isFresh).toBe(false);
      expect(story.now?.evidence.recordedAt).toBe("2026-10-14T12:00:00.000Z");
      expect(story.deltaGbp).toBeNull();
      const markup = renderToStaticMarkup(createElement(VenuePriceStory, { venue, drops: [report] }));
      expect(markup).not.toContain("14 October 2026");
      expect(markup).not.toContain("When this price was seen is not recorded.");
      expect(markup).not.toContain("vs earlier price");
      expect(markup).not.toContain("A pint here was");
    },
  );

  it("keeps a price without exposing its unsafe publisher link", () => {
    const venue = listedVenue();
    Object.assign(venue, { sourcedPrice: {
      provenance: "sourced", sourceLabel: "The Anchor menu", sourceUrl: "javascript:alert(1)", observedAt: "",
    } });
    const markup = renderToStaticMarkup(createElement(VenuePriceStory, { venue, drops: [] }));
    expect(markup).not.toContain("The Anchor menu");
    expect(markup).not.toContain("Link unavailable");
    expect(markup).not.toContain("Source read date unknown");
    expect(markup).not.toContain("javascript:");
  });

  it("gives the committed TânVân bottled-beer record no pint baseline", () => {
    const rows = JSON.parse(readFileSync(
      new URL("../public/data/pint_prices_app_dataset.json", import.meta.url), "utf8",
    )) as VenuePrice[];
    const venue = groupVenuePrices(rows.filter((row) => row.app_price_id === "app_price_001013"))[0]!;
    expect(venue.id).toBe("venue-16crofi");
    expect(venue.cheapestPrice).toBeNull();
    const story = computeVenuePriceStory(venue, [], NOW);
    expect(story.baseline).toBeNull();
    const markup = renderToStaticMarkup(createElement(VenuePriceStory, { venue, drops: [] }));
    expect(markup).not.toContain("£5.00");
  });

  it("shows the newer listed row the headline shows, not the superseded dataset price", () => {
    const listed = {
      priceGbp: 6.2, drinkLabel: "AMSTEL", servingSize: "pint", publisher: "thealbionpub.com",
      sourceUrl: "https://www.thealbionpub.com/uploads/drink.pdf", observedAt: "2026-10-12T20:05:37.035Z",
    };
    const venue = Object.assign(v({
      id: "v1", name: "The Albion", cheapestPrice: 5.5, cheapestPint: "AMSTEL",
      prices: [{
        pint_name: "AMSTEL", measure: "pint", price_gbp: 5.5,
        pub_url: "https://pint-prices.com/pub/albion", scraped_at_values: "2026-09-09T13:07:13Z",
      } as VenuePrice],
    }), { bundlePrices: { listed } });
    expect(computeVenuePriceStory(venue, [], NOW).baseline).toMatchObject({
      gbp: 6.2, label: "Listed",
      evidence: { drink: "AMSTEL", serving: "pint", publisher: "thealbionpub.com", recordedAt: listed.observedAt },
    });
    const markup = renderToStaticMarkup(createElement(VenuePriceStory, { venue, drops: [] }));
    expect(markup).toContain("£6.20");
    expect(markup).not.toContain("£5.50");

    const listedOnly = Object.assign(v({ id: "v1", name: "The Albion", cheapestPrice: null }), { bundlePrices: { listed } });
    expect(computeVenuePriceStory(listedOnly, [], NOW).baseline?.gbp).toBe(6.2);
  });

  it("keeps a merged community amount with its own report instead of the old dataset row", () => {
    const report = drop({
      venueId: "v1", priceGbp: 3, drink: "Guinness", measure: "pint", provenance: "contributor",
      handle: "@reporter", createdAt: "2026-10-14T12:00:00Z",
    });
    const venue = v({
      id: "v1", name: "The Anchor", cheapestPrice: 3, cheapestPint: "Guinness",
      latestContributorPrice: 3, latestContributorAt: report.createdAt,
      prices: [{
        pint_name: "PRAVHA", measure: "pint", price_gbp: 4,
        pub_url: "https://pint-prices.com/pub/anchor", scraped_at_values: "2026-10-02T12:00:00Z",
      } as VenuePrice],
    });
    const story = computeVenuePriceStory(venue, [report], NOW);
    expect(story.baseline).toBeNull();
    expect(story.now).toMatchObject({
      gbp: 3, provenance: "contributor",
      evidence: { drink: "Guinness", serving: "pint", publisher: "Reported by @reporter" },
    });
    expect(story.deltaGbp).toBeNull();
    const markup = renderToStaticMarkup(createElement(VenuePriceStory, { venue, drops: [report] }));
    expect(markup).not.toContain("Baseline on record");
    expect(markup).not.toMatch(/pravha/i);
    expect(markup).not.toContain("Pint Prices");
    expect(markup.match(/£3\.00/g)).toHaveLength(1);
    expect(markup).not.toContain("Reported by @reporter");
    expect(markup).not.toContain("Price comparison unavailable");
  });

  it("resolves separate price records without dating a price from a memory's era", () => {
    const venue = v({ id: "v1", name: "The Anchor", cheapestPrice: 4 });
    const drops = [
      drop({
        venueId: "v1",
        priceGbp: 6,
        provenance: "contributor",
        createdAt: "2026-06-01T00:00:00.000Z",
      }),
      drop({
        venueId: "v1",
        priceGbp: 1.2,
        era: "Dad's round, 1985",
        provenance: "anecdote",
        handle: "@ken",
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    ];
    const story = computeVenuePriceStory(venue, drops);

    expect(story.isEmpty).toBe(false);
    expect(story.baseline).toEqual({
      gbp: 4,
      provenance: "sourced",
      label: "Price on record",
      evidence: {
        drink: null,
        serving: null,
        publisher: null,
        sourceUrl: null,
        recordedAt: null,
        dateKind: "read",
      },
    });
    // "now" is the newest priced drop (the £6 contributor).
    expect(story.now?.gbp).toBe(6);
    expect(story.now?.provenance).toBe("contributor");
    // The two amounts have no matching drink/serving evidence.
    expect(story.deltaGbp).toBeNull();
    expect(story.pct).toBeNull();

    const markup = renderToStaticMarkup(createElement(VenuePriceStory, { venue, drops }));
    expect(markup).not.toContain("A pint here was");
  });

  it("distinguishes aged community prices without rendering their attribution", () => {
    const venue = v({ id: "v8", name: "The Sir Christopher Hatton", cheapestPrice: 4.5 });
    const staleDrop = drop({
      venueId: "v8",
      priceGbp: 4.7,
      provenance: "contributor",
      createdAt: new Date(NOW - 39 * DAY_MS).toISOString(),
    });
    const freshDrop = drop({
      venueId: "v8",
      priceGbp: 4.7,
      provenance: "contributor",
      createdAt: new Date(NOW - 1 * DAY_MS).toISOString(),
    });

    expect(computeVenuePriceStory(venue, [staleDrop], NOW).now?.label).not.toMatch(/tonight/i);
    expect(computeVenuePriceStory(venue, [staleDrop], NOW).now?.label).toContain(
      "logged 39 days ago",
    );

    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const staleMarkup = renderToStaticMarkup(
      createElement(VenuePriceStory, { venue, drops: [staleDrop] }),
    );
    const freshMarkup = renderToStaticMarkup(
      createElement(VenuePriceStory, { venue, drops: [freshDrop] }),
    );
    vi.useRealTimers();

    expect(staleMarkup).not.toContain("Community tonight");
    expect(staleMarkup).not.toContain('class="vpsBarLabel">Now</span>');
    expect(staleMarkup).not.toContain("logged 39 days ago");
    expect(staleMarkup).toContain("£4.70");
    expect(staleMarkup).toMatch(/vpsPriceNow[^>]*>£4.70<\/span>/);
    expect(freshMarkup).toContain("£4.70");
    expect(freshMarkup).not.toMatch(/vpsPriceNow[^>]*>£4.70<span/);
    expect(freshMarkup).not.toContain("Community tonight");
  });
});
