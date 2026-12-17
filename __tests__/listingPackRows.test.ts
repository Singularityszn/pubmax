import { expect, it } from "vitest";
import { listingPackRows, pubWatchPageAdditions } from "@/lib/harvest/listingPackRows";

const original = { venueId: "venue-a", sourceUrl: "https://thepubexchange.com/pubs/a", drinkLabel: "Guinness", priceGbp: 5 };
const extra = { venueId: "venue-b", sourceUrl: "https://thepubexchange.com/pubs/b", drinkLabel: "Guinness", priceGbp: 6 };
const full = { sourceId: "pubexchange-uk", readAt: "2026-12-05T00:00:00Z", rows: [original] };
const partial = { sourceId: "pubexchange-uk", readAt: "2026-12-15T00:00:00Z", rows: [extra] };

it("keeps distinct drinks on the same new pub page without reusing an existing venue or another pub's URL", () => {
  const second = { ...extra, drinkLabel: "Cruzcampo", priceGbp: 5.6 };
  const rows = [
    { ...extra, sourceUrl: original.sourceUrl }, { ...extra, venueId: original.venueId },
    extra, second, { ...extra, priceGbp: 7 }, { ...second, venueId: "venue-c" },
    { ...extra, sourceUrl: "https://thepubexchange.com/pubs/other" },
  ];
  expect(listingPackRows(full, { ...partial, rows })).toEqual([original, extra, second]);
});

it("ignores a supplement from a different publisher, or one superseded by the full read", () => {
  expect(listingPackRows(full, { ...partial, sourceId: "cheapestpint-uk" })).toEqual([original]);
  expect(listingPackRows(full, { ...partial, readAt: full.readAt })).toEqual([original]);
  expect(listingPackRows(full, { ...partial, readAt: "invalid" })).toEqual([original]);
});

it("keeps undated Pint Prices borough rows from returning through The Pub Exchange", () => {
  const mapOnly = { ...extra, priceSource: "Pint Prices", dateBasis: "read" };
  const dated = { ...extra, priceSource: "UniPints", observedAt: "2026-09-23" };
  expect(listingPackRows(full, { ...partial, rows: [mapOnly, dated] })).toEqual([original, dated]);
});

it("keeps one quote per Cheapest Pint pub even for different labels", () => {
  const sourceId = "cheapestpint-uk";
  const second = { ...extra, drinkLabel: "Foster's" };
  expect(listingPackRows({ ...full, sourceId }, { ...partial, sourceId, rows: [extra, second] })).toEqual([original, extra]);
});

it("keeps each PubWatch drink and serving at a missing venue only once", () => {
  const sourceId = "pubwatch-uk";
  const wine = { ...extra, drinkLabel: "House", drinkSubtype: "wine-red", servingSize: "125ml" };
  const white = { ...wine, drinkSubtype: "wine-white" };
  const large = { ...wine, servingSize: "175ml" };
  const rows = [extra, wine, white, large, { ...wine, priceGbp: 9 }, { ...large, sourceUrl: original.sourceUrl }];
  expect(listingPackRows({ ...full, sourceId }, { ...partial, rows, sourceId })).toEqual([
    original, extra, wine, white, large,
  ]);
});

it("adds PubWatch pints when the same pub page previously had only wine", () => {
  const sourceId = "pubwatch-uk";
  const wine = {
    ...original, venueId: "venue-uk-n2561724243", category: "wine", observedAt: "2026-12-14", drinkLabel: "House red",
    sourceUrl: "https://pubwatchuk.co.uk/london/venue/london--never-for-ever--n2561724243", servingSize: "125ml",
  };
  const lager = { ...wine, category: "beer", drinkLabel: "Lager", servingSize: "Pint", priceGbp: 6.9 };
  const cider = { ...lager, category: "other", drinkLabel: "Cider" };
  const base = { ...full, sourceId, rows: [wine] };
  const later = { ...partial, sourceId, rows: [
    { ...lager, sourceUrl: "https://pubwatchuk.co.uk/london/venue/another--pub--n99" },
    { ...lager, venueId: "venue-uk-n99" }, { ...lager, servingSize: "Half pint" },
    { ...wine, priceGbp: 8 }, lager, { ...lager, priceGbp: 6 }, cider,
  ] };
  const invalid = ["", "2026-12-32", "2026-02-29", "2026-12-16"].map(observedAt => ({ ...lager, observedAt }));
  expect(pubWatchPageAdditions(base, { ...later, rows: invalid })).toEqual([]);
  expect(pubWatchPageAdditions(base, later)).toEqual([lager, cider]);
  expect(pubWatchPageAdditions({ ...base, rows: [wine, lager] }, later)).toEqual([cider]);
  expect(pubWatchPageAdditions({ ...base, rows: [wine, cider] }, later)).toEqual([lager]);
  expect(pubWatchPageAdditions({ ...base, readAt: later.readAt }, later)).toEqual([]);
  expect(pubWatchPageAdditions(base, { ...later, sourceId: "pubexchange-uk" })).toEqual([]);
  expect(pubWatchPageAdditions(base, { ...later, readAt: "bad" })).toEqual([]);
});

it("keeps a new glass size without duplicating the prior drink or changing its price", () => {
  const sourceId = "pubwatch-uk";
  const white = { ...extra, category: "wine", observedAt: "2026-12-14", drinkLabel: "House", drinkSubtype: "wine-white", servingSize: "125ml" };
  const large = { ...white, servingSize: "175ml" };
  const red = { ...white, drinkSubtype: "wine-red" };
  const rows = [{ ...white, drinkLabel: " HOUSE ", priceGbp: 8 }, large, large, red, { ...red, venueId: "elsewhere" }];
  expect(pubWatchPageAdditions({ ...full, sourceId, rows: [white] }, { ...partial, sourceId, rows })).toEqual([large, red]);
});

it("admits a newer dated pint from the same page for ordinary bundle comparison", () => {
  const sourceId = "pubwatch-uk";
  const pint = {
    venueId: "venue-uk-n9", sourceUrl: "https://pubwatchuk.co.uk/london/venue/london--the-pub--n9",
    drinkLabel: "Lager", category: "beer", servingSize: "Pint", priceGbp: 5.75, observedAt: "2026-10-19",
  };
  const fresh = { ...pint, priceGbp: 6.1, observedAt: "2026-12-14" };
  const pack = { ...full, sourceId, rows: [pint] };
  const read = (rows: (typeof fresh)[]) => pubWatchPageAdditions(pack, { ...partial, sourceId, rows });
  expect(read([fresh])).toEqual([fresh]);
  expect(read([{ ...fresh, priceGbp: 4 }])).toEqual([{ ...fresh, priceGbp: 4 }]);
  expect(read([{ ...fresh, priceGbp: 5.75 }])).toEqual([{ ...fresh, priceGbp: 5.75 }]);
  expect(read([
    { ...fresh, observedAt: pint.observedAt }, { ...fresh, observedAt: "2026-10-18" },
    { ...fresh, observedAt: "2026-12-16" }, { ...fresh, observedAt: "2026-11-31" },
    { ...fresh, venueId: "venue-uk-w3" }, { ...fresh, sourceUrl: pint.sourceUrl + "-elsewhere" },
    { ...fresh, servingSize: "Half pint" }, { ...fresh, category: "other" },
  ])).toEqual([]);
  expect(read([fresh, fresh])).toEqual([fresh]);
  expect(pubWatchPageAdditions({ ...pack, rows: [fresh, pint] }, {
    ...partial, sourceId, rows: [{ ...fresh, observedAt: "2026-12-13" }],
  })).toEqual([]);
  expect(pubWatchPageAdditions({ ...pack, readAt: partial.readAt }, {
    ...partial, sourceId, rows: [fresh],
  })).toEqual([]);
});
