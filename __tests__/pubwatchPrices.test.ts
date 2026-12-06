import { describe, expect, it } from "vitest";

import { pubWatchPageNamesPub, pubWatchPriceRows, pubWatchVenueRef, readPubWatchVenue } from "@/lib/harvest/pubwatch";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { buildPubWatchPack } from "../scripts/build_pubwatch_prices.mjs";
import { addListingSiteRows, osmPubIdentities, ownReadingDays, ownReadingKey } from "../scripts/build_uk_price_bundle.mjs";

const stamp = (day: string) =>
  `<td class="num small"><span class="badge badge-yellow">PubWatch UK Sourced</span> <span class="muted">${day}</span></td>`;

const PAGE = `
<section><h2>Menu Prices</h2><table class="venue-prices"><tbody>
<tr class="price-row" data-item="hot_chips" data-price="3.95"><th>Chips</th><td class="price">£3.95</td>${stamp("19/10/2026")}</tr>
</tbody></table></section>
<section><h2>Beer (Pint)</h2><table class="venue-prices"><tbody>
<tr class="price-row" data-item="beer" data-beer="lager" data-price="6.50"><th>Lager</th><td class="price">£6.50</td>${stamp("02/11/2026")}</tr>
<tr class="price-row" data-item="beer" data-beer="guinness" data-price="7.20"><th>Guinness</th><td class="price">£7.20</td><td class="num small"></td></tr>
<tr class="price-row" data-item="beer" data-beer="cider" data-price="6.00"><th>Cider</th><td class="price">£6.00</td>${stamp("05/11/2026")}</tr>
<tr class="price-row" data-item="beer" data-beer="stout" data-price="65.00"><th>Stout</th><td class="price">£65.00</td>${stamp("02/11/2026")}</tr>
<tr class="price-row" data-item="beer" data-beer="ale_bitter"><th>Ale &amp; Bitter</th><td colspan="2" class="muted">No pint price yet</td></tr>
</tbody></table></section>
<section><h2>Wine</h2><table class="venue-prices"><tbody>
<tr class="price-row" data-item="white_wine" data-price="8.75"><th>White Wine<br><span class="muted small">Rebeland Swartland Chenin Blanc · 125ml</span></th><td class="price">£8.75</td>${stamp("19/10/2026")}</tr>
<tr class="price-row" data-item="red_wine" data-price="8.75"><th>Red Wine<br><span class="muted small">House Red</span></th><td class="price">£8.75</td>${stamp("19/10/2026")}</tr>
</tbody></table></section>`;

describe("readPubWatchVenue", () => {
  it("matches venue names across apostrophes and accents without accepting a different pub", () => {
    const path = (slug: string) => `/london/venue/london--${slug}--n1`;
    expect(pubWatchPageNamesPub(path("o-malley-s-irish-bar-kitchen"), "O'Malley's Irish Bar & Kitchen")).toBe(true);
    expect(pubWatchPageNamesPub(path("bar-am-ricain"), "Bar Américain")).toBe(true);
    expect(pubWatchPageNamesPub(path("c-page-s"), "Cépages")).toBe(true);
    expect(pubWatchPageNamesPub(path("ran-m-r"), "Òran Mór")).toBe(true);
    expect(pubWatchPageNamesPub(path("the-white-swan"), "The Wild Swan")).toBe(false);
  });
  it("takes only drinks with their own dated stamp, a printed measure and a plausible price", () => {
    expect(readPubWatchVenue(pubWatchPriceRows(PAGE), "2026-12-04T10:00:00.000Z")).toEqual([
      { category: "beer", drinkLabel: "Lager", servingSize: "Pint", priceGbp: 6.5, observedAt: "2026-11-02" },
      { category: "other", drinkLabel: "Cider", servingSize: "Pint", priceGbp: 6, observedAt: "2026-11-05" },
      {
        category: "wine",
        drinkLabel: "Rebeland Swartland Chenin Blanc",
        servingSize: "125ml",
        priceGbp: 8.75,
        observedAt: "2026-10-19",
      },
    ]);
  });

  it("reads the OSM reference only from a venue path in the pack's own regions", () => {
    expect(pubWatchVenueRef("/london/venue/london--brewdog-paddington--n2492718707")).toBe("n2492718707");
    expect(pubWatchVenueRef("/manchester/venue/manchester--the-pub--w12")).toBeNull();
    expect(pubWatchVenueRef("/yorkshire/venue/leeds--the-pub--w12")).toBeNull();
    expect(pubWatchVenueRef("/scotland/venue/edinburgh--the-pub--n7", "south-scotland-wales")).toBe("n7");
    expect(pubWatchVenueRef("/yorkshire/venue/leeds--the-pub--w12", "south-scotland-wales")).toBeNull();
  });
});

describe("buildPubWatchPack", () => {
  it("names the venue by the page's own reference and skips a cache entry filed under another", () => {
    const rows = pubWatchPriceRows(PAGE);
    const pack = buildPubWatchPack(
      [
        { ref: "w257334015", facts: { path: "/london/venue/london--the-brown-bear--w257334015", readAt: "2026-12-04T10:00:00.000Z", rows } },
        { ref: "n1", facts: { path: "/london/venue/london--elsewhere--n2", readAt: "2026-12-04T10:00:00.000Z", rows } },
      ],
      "https://pubwatchuk.co.uk",
      "london",
      new Map([["w257334015", "The Brown Bear"]]),
    );
    expect(pack.counts).toEqual({ pagesRead: 2, pricedPages: 1, droppedUnnamed: 0, rows: 3 });
    expect(new Set(pack.rows.map((row) => row.venueId))).toEqual(new Set(["venue-uk-w257334015"]));
    expect(pack.rows[0]?.sourceUrl).toBe("https://pubwatchuk.co.uk/london/venue/london--the-brown-bear--w257334015");
  });

  it("builds a regional pack only from pages in that pack's regions", () => {
    const rows = pubWatchPriceRows(PAGE);
    const readAt = "2026-12-04T10:00:00.000Z";
    const pack = buildPubWatchPack(
      [
        { ref: "w12", facts: { path: "/scotland/venue/edinburgh--the-pub--w12", readAt, rows } },
        { ref: "n3", facts: { path: "/london/venue/london--the-other--n3", readAt, rows } },
      ],
      "https://pubwatchuk.co.uk",
      "south-scotland-wales",
      new Map([["w12", "The Pub"]]),
    );
    expect(new Set(pack.rows.map((row) => row.venueId))).toEqual(new Set(["venue-uk-w12"]));
    expect(pack.counts.pagesRead).toBe(1);
  });

  it("skips a page whose pub name shares no distinctive word with the OSM name at its reference", () => {
    const rows = pubWatchPriceRows(PAGE);
    const readAt = "2026-12-04T10:00:00.000Z";
    const page = (ref: string, slug: string) => ({ ref, facts: { path: `/scotland/venue/edinburgh--${slug}--${ref}`, readAt, rows } });
    const pack = buildPubWatchPack(
      [
        page("n1", "walkabout"),
        page("n2", "anatolia-bar-kitchen"),
        page("n3", "the-corkscrew-wine-cheese-bar"),
        page("n4", "the-king-s-head"),
        page("n5", "the-plough"),
        page("n6", "harry-s-bar"),
        page("n7", "the-inn"),
        page("n8", "the-white-horse"),
      ],
      "https://pubwatchuk.co.uk",
      "south-scotland-wales",
      new Map([
        ["n1", "Bar Home"],
        ["n2", "Dolce & Blush Kitchen & Bar"],
        ["n3", "Cookscrew Cheese & Wine Company"],
        ["n4", "The Kings Head"],
        ["n6", "Harry's Bar"],
        ["n7", "The Inn"],
        ["n8", "The Inn"],
      ]),
    );
    expect(new Set(pack.rows.map((row) => row.venueId))).toEqual(new Set(["venue-uk-n3", "venue-uk-n4", "venue-uk-n6", "venue-uk-n7"]));
  });
});

describe("addListingSiteRows for PubWatch UK", () => {
  function run(rows: Record<string, unknown>[], baselineDays = new Map<string, string>()) {
    const pushed: UkPriceBundleRow[] = [];
    const report = { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0, droppedOtherBranch: 0 };
    addListingSiteRows(rows, {
      listing: { sourceId: "pubwatch-uk", publisher: "PubWatch UK" },
      owners: new Map([["n9", "venue-curated-nine"]]),
      servedRefs: new Set(["n9"]),
      baselineDays,
      pubIdentities: new Map([["node/9", { name: "The Pub" }]]),
      push: (row) => pushed.push(row),
      report,
    });
    return { pushed, report };
  }

  it("keeps the row's own category and credits PubWatch UK, and refuses a page on another listing's host", () => {
    const { pushed, report } = run([
      {
        venueId: "venue-uk-n9",
        sourceUrl: "https://pubwatchuk.co.uk/london/venue/london--the-pub--n9",
        category: "wine",
        drinkLabel: "House White",
        servingSize: "175ml",
        priceGbp: 7.5,
        observedAt: "2026-11-02",
      },
      { venueId: "venue-uk-n9", sourceUrl: "https://guinndex.co.uk/pub/the-pub-london", priceGbp: 6.5, observedAt: "2026-11-02" },
    ]);
    expect(pushed).toHaveLength(1);
    expect(pushed[0]).toMatchObject({
      venueId: "venue-curated-nine",
      category: "wine",
      lane: "listing-site",
      publisher: "PubWatch UK",
      servingSize: "175ml",
      observedAt: "2026-11-02",
    });
    expect(report.droppedRefusedHost).toBe(1);
  });

  it("rejects a different pub name and a mismatched reference in every pack", () => {
    const row = { venueId: "venue-uk-n9", category: "beer", drinkLabel: "Lager", priceGbp: 5, observedAt: "2026-11-02" };
    const { pushed, report } = run([
      { ...row, sourceUrl: "https://pubwatchuk.co.uk/london/venue/london--the-white-pub--n9" },
      { ...row, sourceUrl: "https://pubwatchuk.co.uk/scotland/venue/edinburgh--the-pub--n8" },
      { ...row, sourceUrl: "https://pubwatchuk.co.uk/scotland/venue/edinburgh--the-pub--n9" },
    ]);
    expect(pushed).toHaveLength(1);
    expect(report.droppedOtherBranch).toBe(2);
  });

  it.each([["n", "node"], ["w", "way"], ["r", "relation"]])("rejects White Swan for The Wild Swan at bundle ingestion for %s", (ref, type) => {
    const pushed: UkPriceBundleRow[] = [];
    const report = { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0, droppedOtherBranch: 0 };
    addListingSiteRows([{ venueId: `venue-uk-${ref}9`, sourceUrl: `https://pubwatchuk.co.uk/london/venue/london--white-swan--${ref}9`, category: "beer", priceGbp: 5, observedAt: "2026-11-02" }], {
      listing: { sourceId: "pubwatch-uk", publisher: "PubWatch UK" }, owners: new Map(), servedRefs: new Set([`${ref}9`]),
      pubIdentities: new Map([[`${type}/9`, { name: "The Wild Swan" }]]), push: (row) => pushed.push(row), report,
    });
    expect(pushed).toHaveLength(0);
    expect(report.droppedOtherBranch).toBe(1);
  });

  it("checks drink venue names and holds rows with no OSM name", () => {
    const pushed: UkPriceBundleRow[] = [];
    const report = { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0, droppedOtherBranch: 0, droppedUnnamed: 0 };
    const rows = ["callooh-callay", "another-bar"].map((slug) => ({ venueId: "venue-uk-w163827695", sourceUrl: `https://pubwatchuk.co.uk/london/venue/london--${slug}--w163827695`, category: "beer", priceGbp: 5, observedAt: "2026-11-02" }));
    rows.push({ ...rows[0]!, venueId: "venue-uk-n99", sourceUrl: "https://pubwatchuk.co.uk/london/venue/london--unknown--n99" });
    addListingSiteRows(rows, { listing: { sourceId: "pubwatch-uk", publisher: "PubWatch UK" }, owners: new Map(), servedRefs: new Set(), pubIdentities: osmPubIdentities([{ osmId: "way/163827695", name: "Callooh Callay" }]), push: (row) => pushed.push(row), report });
    expect(pushed).toHaveLength(1);
    expect(report.droppedOtherBranch).toBe(1);
    expect(report.droppedUnnamed).toBe(1);
  });

  it("classifies a cached cider as other before publishing", () => {
    const { pushed } = run([{
      venueId: "venue-uk-n9", sourceUrl: "https://pubwatchuk.co.uk/london/venue/london--the-pub--n9",
      category: "beer", drinkLabel: "Cider", servingSize: "Pint", priceGbp: 6, observedAt: "2026-11-05",
    }]);
    expect(pushed[0]).toMatchObject({ category: "other", priceGbp: 6 });
  });

  it("drops a listing older than the pub's own newest menu read of the same drink category only", () => {
    const ownMenu = (category: string, observedAt: string) => ({
      venueId: "venue-curated-nine", category, priceGbp: 5, lane: "site-harvest", standing: "listed",
      sourceUrl: "https://pub.example/drinks", publisher: "pub.example", observedAt, basis: null, sampleSize: null,
    }) as UkPriceBundleRow;
    const days = ownReadingDays(
      [ownMenu("wine", "2026-12-02T20:03:24.944Z"), ownMenu("other", "2026-09-01T10:00:00.000Z")],
      new Map([[ownReadingKey("venue-other", "beer"), "2026-10-01"]]),
    );
    const listing = (category: string, drinkLabel: string, servingSize: string) => ({
      venueId: "venue-uk-n9", sourceUrl: "https://pubwatchuk.co.uk/london/venue/london--the-pub--n9",
      category, drinkLabel, servingSize, priceGbp: 6.5, observedAt: "2026-08-08",
    });
    const { pushed, report } = run(
      [listing("beer", "Lager", "Pint"), listing("wine", "House White", "175ml"), listing("beer", "Cider", "Pint")],
      days,
    );
    expect(pushed.map((row) => [row.category, row.drinkLabel])).toEqual([["beer", "Lager"]]);
    expect(report.droppedOlderThanOnRecord).toBe(2);
  });
});
