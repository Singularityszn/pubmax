import { describe, expect, it } from "vitest";

import {
  PUBWATCH_PACKS, isPubWatchMenuWine, pubWatchPageNamesPub, pubWatchPriceRows, pubWatchRecordedRows,
  pubWatchVenueRef, publishablePubWatchRows, readPubWatchVenue,
} from "@/lib/harvest/pubwatch";
import { isMenuOnlyWineServing } from "@/lib/bundleDrinkFields";
import { applySlimListingPrices } from "@/lib/slimListedPints";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { SlimVenue } from "@/lib/venuesSlim";
import { buildPubWatchPack, recheckPubWatchPack } from "../scripts/build_pubwatch_prices.mjs";
import { addListingSiteRows, curatedBaselineDays, osmPubIdentities } from "../scripts/build_uk_price_bundle.mjs";
import { ownReadingDays, ownReadingKey } from "../scripts/lib/ownReadings.mjs";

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
        drinkSubtype: "wine-white",
        servingSize: "125ml",
        priceGbp: 8.75,
        observedAt: "2026-10-19",
      },
    ]);
  });

  it("takes a wine only at a UK wine-glass measure", () => {
    const wine = (measure: string) =>
      `<tr class="price-row" data-item="white_wine" data-price="7.50"><th>White Wine<br><span class="muted small">Picpoul · ${measure}</span></th><td class="price">£7.50</td>${stamp("19/10/2026")}</tr>`;
    const page = ["25ml", "50ml", "75ml", "100ml", "125ml", "150ml", "175ml", "250ml", "750ml"].map(wine).join("");
    expect(readPubWatchVenue(pubWatchPriceRows(page), "2026-12-04T10:00:00.000Z").map((row) => row.servingSize))
      .toEqual(["125ml", "150ml", "175ml", "250ml"]);
  });

  it("keeps the wine colour, names a placeholder by its heading and drops an exact duplicate", () => {
    const wine = (item: string, heading: string, detail: string, price = "7.00") =>
      `<tr class="price-row" data-item="${item}" data-price="${price}"><th>${heading}<br><span class="muted small">${detail}</span></th><td class="price">£${price}</td>${stamp("05/08/2026")}</tr>`;
    const page = [
      wine("white_wine", "White Wine", "unknown · 125ml"),
      wine("red_wine", "Red Wine", "unknown · 125ml"),
      wine("red_wine", "Red Wine", "Ruelas · 125ml", "6.75"),
      wine("red_wine", "Red Wine", "Ruelas · 125ml", "6.75"),
      wine("white_wine", "White Wine", "Domaine A · Cuvée B · 175ml", "9.00"),
    ].join("");
    expect(readPubWatchVenue(pubWatchPriceRows(page), "2026-12-04T10:00:00.000Z")).toEqual([
      { category: "wine", drinkLabel: "White Wine", drinkSubtype: "wine-white", servingSize: "125ml", priceGbp: 7, observedAt: "2026-08-05" },
      { category: "wine", drinkLabel: "Red Wine", drinkSubtype: "wine-red", servingSize: "125ml", priceGbp: 7, observedAt: "2026-08-05" },
      { category: "wine", drinkLabel: "Ruelas", drinkSubtype: "wine-red", servingSize: "125ml", priceGbp: 6.75, observedAt: "2026-08-05" },
      { category: "wine", drinkLabel: "Domaine A · Cuvée B", drinkSubtype: "wine-white", servingSize: "175ml", priceGbp: 9, observedAt: "2026-08-05" },
    ]);
  });

  it("routes all twelve UK regions to exactly one PubWatch pack", () => {
    const regions = [
      "london", "scotland", "north-west", "north-east", "yorkshire", "west-midlands", "east-midlands",
      "south-east", "south-west", "east-of-england", "wales", "northern-ireland",
    ];
    expect(Object.values(PUBWATCH_PACKS).flatMap(pack => [...pack.regions]).sort()).toEqual(regions.sort());
  });

  it("reads the OSM reference only from a venue path in the pack's own regions", () => {
    expect(pubWatchVenueRef("/london/venue/london--brewdog-paddington--n2492718707")).toBe("n2492718707");
    expect(pubWatchVenueRef("/manchester/venue/manchester--the-pub--w12")).toBeNull();
    expect(pubWatchVenueRef("/yorkshire/venue/leeds--the-pub--w12")).toBeNull();
    expect(pubWatchVenueRef("/scotland/venue/edinburgh--the-pub--n7", "south-scotland-wales")).toBe("n7");
    expect(pubWatchVenueRef("/yorkshire/venue/leeds--the-pub--w12", "south-scotland-wales")).toBeNull();
    expect(pubWatchVenueRef("/yorkshire/venue/leeds--the-pub--w12", "north-midlands")).toBe("w12");
    expect(pubWatchVenueRef("/london/venue/london--brewdog-paddington--n2492718707", "north-midlands")).toBeNull();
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

  it("rechecks a committed pack through the reading rules without a cache", () => {
    const row = (venueId: string, drinkLabel: string, servingSize: string) => ({
      venueId, sourceUrl: `https://pubwatchuk.co.uk/london/venue/london--pub--${venueId.slice(9)}`,
      category: "wine" as const, drinkLabel, servingSize, priceGbp: 7.5, observedAt: "2026-10-19",
    });
    const kept = row("venue-uk-n1", "La Colombe Merlot", "175ml");
    const pack = {
      source: "PubWatch UK", sourceId: "pubwatch-uk", readAt: "2026-12-04T20:10:26.393Z",
      counts: { pagesRead: 3, pricedPages: 3, rows: 5 },
      rows: [kept, { ...kept }, row("venue-uk-n2", "Blanc Vé 2024", "25ml"), row("venue-uk-n3", "unknown", "125ml"), row("venue-uk-n1", "Rosé", "750ml")],
    };
    const rechecked = recheckPubWatchPack(pack);
    expect(rechecked.rows).toEqual([kept]);
    expect(rechecked.counts).toEqual({ pagesRead: 3, pricedPages: 1, rows: 1 });
    expect(recheckPubWatchPack(rechecked)).toEqual(rechecked);
  });
});

describe("addListingSiteRows for PubWatch UK", () => {
  function run(rows: Record<string, unknown>[], baselineDays = new Map<string, string>()) {
    const pushed: UkPriceBundleRow[] = [];
    const report = { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0, droppedReadDatedOnPriced: 0, droppedReadDatedUnsourced: 0, droppedOtherBranch: 0 };
    addListingSiteRows([{ listing: { sourceId: "pubwatch-uk", publisher: "PubWatch UK" }, rows }], {
      owners: new Map([["n9", "venue-curated-nine"]]),
      servedRefs: new Set(["n9"]),
      baselineDays,
      pubIdentities: new Map([["node/9", { name: "The Pub" }]]),
      push: (row) => pushed.push(row),
      report,
    });
    return { pushed, report };
  }

  it("keeps the reviewed White Swan listing only at the same Fetter Lane pub", () => {
    const ref = "n350437645";
    const path = "/london/venue/london--white-swan--n350437645";
    const pub = {
      name: "The WIld Swan", address: "99, Fetter Lane, London, EC4A 1BT",
      website: "http://wildswanlondon.co.uk/",
    };
    const page = { ref, facts: { path, readAt: "2026-12-04T10:00:00.000Z", rows: pubWatchPriceRows(PAGE) } };
    const pack = buildPubWatchPack([page], "https://pubwatchuk.co.uk", "london", new Map([[ref, pub]]));
    expect(pack.rows).toHaveLength(3);
    const read = (identity = pub, url = path) => {
      const pushed: UkPriceBundleRow[] = [];
      const row = {
        venueId: "venue-uk-" + ref, sourceUrl: "https://pubwatchuk.co.uk" + url,
        category: "beer", drinkLabel: "Ale & Bitter", servingSize: "Pint", priceGbp: 5, observedAt: "2026-11-02",
      };
      addListingSiteRows([{ listing: { sourceId: "pubwatch-uk", publisher: "PubWatch UK" }, rows: [row] }], {
        owners: new Map(), servedRefs: new Set([ref]), pubIdentities: new Map([["node/350437645", identity]]),
        push: (item) => pushed.push(item),
        report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 },
      });
      return pushed;
    };
    expect(read()).toMatchObject([{ venueId: "venue-uk-n350437645", priceGbp: 5, servingSize: "Pint" }]);
    expect(read({ ...pub, address: "1, Fetter Lane, London, EC4A 1BT" })).toEqual([]);
    expect(read({ ...pub, website: "https://other.example/" })).toEqual([]);
    expect(read({ ...pub, name: "The Green Swan" })).toEqual([]);
    expect(read(pub, path.replace("white-swan", "black-swan"))).toEqual([]);
    expect(read(pub, path.replace(ref, "n123"))).toEqual([]);
  });

  it("keeps a PubWatch page on its original ref and follows only the reviewed pub at the same address", () => {
    const sourceUrl = "https://pubwatchuk.co.uk/london/venue/london--the-furzedown--n194249790";
    const row = {
      venueId: "venue-uk-n194249790", sourceUrl, priceGbp: 6.5, observedAt: "2026-08-05",
      category: "beer", drinkLabel: "Guinness", servingSize: "Pint",
    };
    const pub = { osmId: "way/1549204034", name: "The Furzedown", postcode: "SW16 6NR", lat: 51.4243853, lng: -0.1419739 };
    const read = (current = pub, url = sourceUrl, served = "w1549204034") => {
      const pushed: UkPriceBundleRow[] = [];
      addListingSiteRows([{ listing: { sourceId: "pubwatch-uk", publisher: "PubWatch UK" }, rows: [{ ...row, sourceUrl: url }] }], {
        owners: new Map(), servedRefs: new Set([served]), pubIdentities: osmPubIdentities([current]),
        push: (item) => pushed.push(item),
        report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 },
      });
      return pushed;
    };
    expect(read()).toMatchObject([{ ...row, venueId: "venue-uk-w1549204034" }]);
    expect(read({ ...pub, name: "The Crown" })).toEqual([]);
    expect(read({ ...pub, postcode: "SW16 7XX" })).toEqual([]);
    expect(read({ ...pub, lat: 51.432 })).toEqual([]);
    expect(read(pub, sourceUrl.replace("n194249790", "w1549204034"))).toEqual([]);
    expect(read(pub, sourceUrl.replace("furzedown", "crown"))).toEqual([]);
    expect(read(pub, sourceUrl, "n42")).toEqual([]);
  });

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

  it("uses the listed wine colour over name guesses and keeps explicit wine styles", () => {
    const wine = (drinkLabel: string, drinkSubtype: string) => ({
      venueId: "venue-uk-n9", sourceUrl: "https://pubwatchuk.co.uk/london/venue/london--the-pub--n9",
      category: "wine", drinkLabel, drinkSubtype, servingSize: "125ml", priceGbp: 6.75, observedAt: "2026-10-19",
    });
    const { pushed } = run([
      wine("Ruelas", "wine-red"),
      wine("Red Rock Verdelho", "wine-white"),
      wine("The White Hart House Red", "wine-red"),
      wine("Alegro Rioja Blanco", "wine-white"),
      wine("Picpoul de Pinet Rosé", "wine-white"),
      wine("Prosecco", "wine-white"),
      wine("House", "beer-lager"),
    ]);
    expect(pushed.map((row) => [row.drinkLabel, row.drinkSubtype])).toEqual([
      ["Ruelas", "wine-red"],
      ["Red Rock Verdelho", "wine-white"],
      ["The White Hart House Red", "wine-red"],
      ["Alegro Rioja Blanco", "wine-white"],
      ["Picpoul de Pinet Rosé", "wine-rose"],
      ["Prosecco", "wine-sparkling"],
      ["House", undefined],
    ]);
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

  it("keeps a cider pint beside newer aperitifs without overriding a pub's own cider", () => {
    const listing = {
      venueId: "venue-uk-n9", sourceUrl: "https://pubwatchuk.co.uk/london/venue/london--the-pub--n9",
      category: "other", drinkLabel: "Cider", servingSize: "Pint", priceGbp: 6.9, observedAt: "2026-11-02",
    };
    const own = (drinkLabel: string, servingSize: string) => ({
      ...listing, venueId: "venue-curated-nine", name: "The Pub", category: "other", drinkLabel, servingSize, lane: "site-harvest", standing: "listed",
      observedAt: "2026-12-17T12:57:25.098Z", publisher: "pub.example", sourceUrl: "https://pub.example/drinks",
      basis: null, sampleSize: null,
    } satisfies UkPriceBundleRow);
    const aperitif = own("Mancino Vermouth Bianco", "50ml");
    const read = (...rows: UkPriceBundleRow[]) => run([listing], ownReadingDays(rows, new Map())).pushed;
    expect(read(aperitif)).toMatchObject([{ drinkLabel: "Cider", category: "other", priceGbp: 6.9 }]);
    expect(read(aperitif, own("Orchard View Cider", "Pint"))).toEqual([]);
    expect(read(aperitif, own("Cornish Orchard", "568ml"))).toEqual([]);
    expect(read(aperitif, own("Aspall Cider", "unknown"))).toEqual([]);
    for (const serving of ["500ml", "Bottle", "Half pint"]) {
      expect(read(own("Aspall Cider", serving))).toMatchObject([{ drinkLabel: "Cider", servingSize: "Pint", priceGbp: 6.9 }]);
    }
    expect(run([{ ...listing, servingSize: "Bottle" }], ownReadingDays([aperitif], new Map())).pushed).toEqual([]);
  });

  it("dates the pub's own beer reading only by a row that states a live pint", () => {
    const ownBeer = (venueId: string, fields: Partial<UkPriceBundleRow>) => ({
      venueId, category: "beer", priceGbp: 6, lane: "site-harvest", standing: "listed",
      sourceUrl: "https://pub.example/drinks", publisher: "pub.example", observedAt: "2026-11-22T17:30:40.485Z",
      basis: null, sampleSize: null, ...fields,
    }) as UkPriceBundleRow;
    const days = ownReadingDays([
      ownBeer("venue-food", { priceGbp: 11, drinkLabel: "Fish Finger haddock, tartare sauce, lettuce 726Kcal" }),
      ownBeer("venue-bottle", { servingSize: "bottle/can", drinkLabel: "Peroni" }),
      ownBeer("venue-unknown", { servingSize: "unknown", drinkLabel: "Young's Original" }),
      ownBeer("venue-pint", { servingSize: "Pint", drinkLabel: "Young's Original" }),
    ], new Map());
    expect([...days.keys()]).toEqual([ownReadingKey("venue-pint", "beer")]);
  });

  it("keeps the same listing rows when a second build reads the slim index the first one priced", () => {
    const listing = (drinkLabel: string, priceGbp: number, observedAt: string) => ({
      venueId: "venue-uk-n9", sourceUrl: "https://pubwatchuk.co.uk/london/venue/london--the-pub--n9",
      category: "beer", drinkLabel, servingSize: "Pint", priceGbp, observedAt,
    });
    const rows = [listing("Guinness", 6.1, "2026-11-02"), listing("Lager", 5.95, "2026-08-05")];
    const slim = [
      { id: "venue-curated-nine", cheapestPrice: null },
      { id: "venue-curated-ten", cheapestPrice: 5.5, priceSource: "Pint Prices", priceObservedAt: "2026-10-01" },
    ] as unknown as SlimVenue[];
    const build = () => run(rows, ownReadingDays([], curatedBaselineDays(slim))).pushed;
    const first = build();
    applySlimListingPrices(slim, first, Date.parse("2026-12-05T12:00:00.000Z"));
    expect(slim[0]).toMatchObject({ cheapestPrice: 6.1, priceSource: "PubWatch UK" });
    expect(build()).toEqual(first);
    expect(first.map((row) => row.drinkLabel)).toEqual(["Guinness", "Lager"]);
    // A map price can hide an earlier, independent observation at the same pub.
    slim[0] = { ...slim[0]!, priceSource: "thepub.example", bundlePint: true };
    expect(build()).toEqual(first);
    const original = new Map([["venue-curated-nine", [
      { pint_name: "Guinness", price_gbp: 6.2, measure: "pint", scraped_at_values: "2026-10-10" },
    ]]]);
    const baseline = curatedBaselineDays(slim, original);
    expect(baseline.get(ownReadingKey("venue-curated-nine", "beer"))).toBe("2026-10-10");
    expect(run(rows, baseline).pushed.map((row) => row.drinkLabel)).toEqual(["Guinness"]);
    expect(curatedBaselineDays(slim)).toEqual(new Map([[ownReadingKey("venue-curated-ten", "beer"), "2026-10-01"]]));
  });
});

describe("revised PubWatch wine glasses", () => {
  const wine = {
    venueId: "venue-uk-w354954257",
    sourceUrl: "https://pubwatchuk.co.uk/south-west/venue/rural-poole--poole-arms--w354954257",
    category: "wine", drinkSubtype: "wine-red",
    drinkLabel: "Jolaseta Tempranillo, Spain (Bin 22)", servingSize: "125ml",
    priceGbp: 6.1, observedAt: "2026-12-15",
  } as const;
  const full = { source: "PubWatch UK", sourceId: "pubwatch-uk", readAt: "2026-12-16T10:30:00Z" };
  const readAt = "2026-12-19T12:00:00Z";

  it.each([
    ["small glass", "small"],
    ["small glass (ml not", "small"],
    ["small (SML, size not", "small"],
    ["large (volume not st", "large"],
    ["unlabelled smallest", "unlabelled smallest"],
  ])("preserves %s on the menu without inventing a volume", (printedMeasure, servingSize) => {
    const reading = { ...wine, printedMeasure, servingSize };
    expect(isPubWatchMenuWine(reading, readAt)).toBe(true);
    expect(isMenuOnlyWineServing(servingSize)).toBe(true);
    for (const volume of ["125ml", "175ml", "250ml", "bottle", undefined]) {
      expect(isPubWatchMenuWine({ ...reading, servingSize: volume }, readAt)).toBe(false);
    }
    expect(isPubWatchMenuWine({ ...reading, printedMeasure: "unlabelled" }, readAt)).toBe(false);
  });

  it("rejects a calculated 125ml price in stored packs, fresh reads and menu supplements", () => {
    const derived = { ...wine, drinkLabel: "Jolaseta Tempranillo, Spain (Bin 22; derived from 175ml pric" };
    const glass = { ...wine, servingSize: "175ml" };
    const rows = [derived, glass];
    expect(pubWatchRecordedRows({ ...full, rows }, rows, null)).toEqual([glass]);
    expect(publishablePubWatchRows(rows)).toEqual([glass]);
    expect(isPubWatchMenuWine({ ...derived, printedMeasure: "125ml" }, readAt)).toBe(false);
    expect(isPubWatchMenuWine({ ...glass, printedMeasure: "175ml" }, readAt)).toBe(true);
  });

  it("retires only a reviewed earlier name of the same priced glass on its own page", () => {
    const old = { ...wine, drinkLabel: "El Ninot de Paper, Tinto", priceGbp: 7.4 };
    const other = { ...old, servingSize: "175ml" };
    const next = {
      ...old, drinkLabel: "El Ninot de Paper Tinto", priceGbp: 8, observedAt: "2026-12-17",
      replaces: { drinkLabel: old.drinkLabel, observedAt: old.observedAt, priceGbp: old.priceGbp },
    };
    const rows = [old, other];
    type Price = Parameters<typeof pubWatchRecordedRows>[1][number];
    const read = (item: Price, initial: Price[] = rows) => pubWatchRecordedRows(
      { ...full, rows: initial }, initial, { ...full, readAt, rows: [item] },
    );
    expect(read(next)).toEqual([other, next]);
    for (const change of [
      { replaces: undefined }, { observedAt: old.observedAt }, { observedAt: "2026-12-20" },
      { sourceUrl: old.sourceUrl + "-elsewhere" }, { venueId: "venue-uk-n2" }, { drinkSubtype: "wine-white" },
      { priceGbp: -2 }, { replaces: { ...next.replaces, priceGbp: 4 } },
      { replaces: { ...next.replaces, observedAt: "2026-01-01" } },
    ] as const) expect(read({ ...next, ...change })).toContain(old);
    const untyped = { ...old, drinkSubtype: undefined };
    expect(read(next, [untyped])).toEqual([next]);
    expect(read(next, [old, { ...old }])).toContain(old);
  });
});
