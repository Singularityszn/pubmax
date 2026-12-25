import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { priceBucket, pubsToGeoJSON } from "@/lib/mapGeoJson";
import { mapPriceLegend, type MapPriceLegendModel } from "@/lib/mapPriceLegend";
import { deriveMapRenderedState } from "@/lib/mapRenderedState";
import { priceLegendInput } from "@/lib/pubMap";
import type { Venue } from "@/lib/venues";
import {
  applySpoonsValueCut,
  formatUnitsLabel,
  parseSpoonsValuePack,
  spoonsValueCuts,
  spoonsValuePinFor,
  SPOONS_VALUE_RESPONSIBLE_LINE,
  toTableRow,
  type SpoonsValuePack,
} from "@/lib/spoonsValue";

const ROOT = process.cwd();

// The chain the map key rides: one ranked Wetherspoon well above the modal
// round, and one ordinary London pub the ranking says nothing about.
const MODAL_MILLIUNITS = 12_785;

const SPOONS_LANE = {
  byVenueId: new Map([["venue-spoons", { milliunits: 20_000, pence: 995 }]]),
  modalMilliunits: MODAL_MILLIUNITS,
};

function mapVenue(overrides: Partial<Venue>): Venue {
  return {
    id: "venue-1",
    name: "A pub",
    address: "",
    latitude: 51.5,
    longitude: -0.1,
    primaryBorough: "Southwark",
    visibleBoroughs: [],
    prices: [],
    cheapestPrice: null,
    cheapestPint: "",
    averagePrice: null,
    hasStory: false,
    latestContributorPrice: null,
    latestContributorAt: null,
    amenities: {},
    website: "",
    bookingLink: "",
    imageUrl: "",
    description: "",
    dataQualityNotes: [],
    sourceDatasets: [],
    curation: {},
    kind: "pub",
    ...overrides,
  } as unknown as Venue;
}

function spoonsPubsGeoJSON(
  { lane = SPOONS_LANE }: { lane?: typeof SPOONS_LANE | null } = {},
): GeoJSON.FeatureCollection {
  return pubsToGeoJSON(
    [
      mapVenue({ id: "venue-spoons", name: "A Wetherspoon", cheapestPrice: 8.2 }),
      mapVenue({ id: "venue-london", name: "An ordinary pub", cheapestPrice: 5.1 }),
    ],
    new Map(),
    null,
    null,
    null,
    null,
    null,
    null,
    lane,
  );
}

function spoonsLegend(
  drink: { activeLensLabel: string | null; activeLensNoun: string | null } = {
    activeLensLabel: null,
    activeLensNoun: null,
  },
): MapPriceLegendModel {
  return mapPriceLegend(
    priceLegendInput({
      experienceLens: "all",
      activeLensLabel: drink.activeLensLabel,
      activeLensNoun: drink.activeLensNoun,
      drinkIndexStatus: "ready",
      renderedMapState: deriveMapRenderedState(
        spoonsPubsGeoJSON(),
        { brass: "#b" },
        null,
      ),
      spoonsValueLane: SPOONS_LANE,
    }),
  );
}

function loadPack(): SpoonsValuePack {
  const raw = JSON.parse(
    readFileSync(join(ROOT, "public", "data", "spoonme", "rows.json"), "utf8"),
  );
  const pack = parseSpoonsValuePack(raw);
  expect(pack).not.toBeNull();
  return pack as SpoonsValuePack;
}

describe("the imported edition", () => {
  const pack = loadPack();

  it("agrees with the rank the source published, on every row", () => {
    const disagreements = pack.rows.filter(
      (row) => row.rankNumber !== row.sourceRankNumber,
    );
    expect(disagreements).toEqual([]);
  });

  it("joins nearly every pub to a map pin, and never invents one", () => {
    const pinned = pack.rows.filter((row) => row.venueId);
    expect(pinned.length).toBeGreaterThan(750);
    for (const row of pinned) {
      expect(row.venueId).toMatch(/^venue-/);
      // A join is only ever made through a real measurement, so every joined
      // row carries the distance and name agreement it was made on.
      expect(row.venueMatch?.metres).toBeLessThanOrEqual(250);
    }
  });
});

describe("what a pin says", () => {
  const lane = {
    byVenueId: new Map([
      ["venue-uk-n1", { milliunits: 15_000, pence: 995 }],
      ["venue-uk-n2", { milliunits: 12_785, pence: 995 }],
      ["venue-uk-n3", { milliunits: 5_700, pence: 999 }],
    ]),
    modalMilliunits: 12_785,
  };

  it("prints the units with their unit, never a bare number", () => {
    expect(spoonsValuePinFor(lane, "venue-uk-n1")).toEqual({
      bucket: 0,
      label: "15.0 units",
    });
    expect(spoonsValuePinFor(lane, "venue-uk-n3")).toEqual({
      bucket: 2,
      label: "5.7 units",
    });
  });

  it("says nothing at all about a pub the ranking does not hold", () => {
    expect(spoonsValuePinFor(lane, "venue-uk-nobody")).toEqual({
      bucket: 3,
      label: null,
    });
  });
});

describe("the cuts the ranking page offers", () => {
  const pack = loadPack();
  const rows = pack.rows.map(toTableRow);
  const cuts = spoonsValueCuts(rows);

  it("counts every cut against the rows it really selects", () => {
    for (const cut of cuts) {
      expect(applySpoonsValueCut(rows, cut.id).length).toBe(cut.count);
    }
  });

  it("narrows without re-ranking, so a rank always means the same thing", () => {
    const airports = applySpoonsValueCut(rows, "airports");
    expect(airports.length).toBeGreaterThan(0);
    for (const row of airports) {
      expect(row.rank).toBe(rows.find((all) => all.id === row.id)?.rank);
    }
  });
});

describe("a malformed body reads as absent, never as an empty ranking", () => {
  it("refuses a credit whose source is not an https address", () => {
    // Three surfaces render `sourceUrl` as an href, so a string that is not an
    // https address is not a credit: it is a link this lane would ask a reader
    // to follow on our word. A credit that will not parse fails the WHOLE pack.
    const pack = loadPack();
    for (const sourceUrl of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://spoonme.vercel.app/report",
      "spoonme.vercel.app/report",
      "https://spoonme.vercel.app/report with a space",
    ]) {
      expect(
        parseSpoonsValuePack({
          ...pack,
          provenance: { ...pack.provenance, sourceUrl },
        }),
        sourceUrl,
      ).toBeNull();
    }
    expect(
      parseSpoonsValuePack({
        ...pack,
        provenance: { ...pack.provenance, sourceUrl: "https://example.com/report" },
      }),
    ).not.toBeNull();
  });
});

describe("this is not a price lane, and the tree is held to it", () => {
  // The modules that decide what a PRICE may claim. None of them may so much as
  // mention this lane: a units count read off somebody else's menu can never
  // become pin price colour, a cheapest-pint bucket, a standing or the Index.
  // Same fence lib/priceHistory.ts and lib/priceEstimate.ts already wear.

  // WHAT THE CHAIN ANSWERS, not what its source says. The test that used to
  // stand here asserted `geojson.ts`'s own text and wrote the defect down as
  // intent: the lens returned its units band AS `bucket`, the price property
  // every downstream surface reads, and the map key then printed "£5.15 or
  // less" over a Wetherspoon whose pint price this lane holds nothing about.
  // Every module below is pure and importable, so the behaviour is the fence.
  it("paints the lens's band and leaves the price bucket alone", () => {
    const data = spoonsPubsGeoJSON();
    const [ranked, ordinary] = data.features;
    // The ranked pub is band 0 under the lens and keeps its own price bucket,
    // because the two answers are two properties.
    expect(ranked?.properties?.spoonsBucket).toBe(0);
    expect(ranked?.properties?.bucket).toBe(priceBucket(8.2));
    expect(ranked?.properties?.priceLabel).toBe(formatUnitsLabel(20_000));
    // Nothing on a lens pin claims a price standing.
    expect(ranked?.properties?.standing).toBeUndefined();
    // A pub outside the ranking says nothing under the lens and keeps its own
    // price bucket underneath.
    expect(ordinary?.properties?.spoonsBucket).toBe(3);
    expect(ordinary?.properties?.bucket).toBe(priceBucket(5.1));
    expect(ordinary?.properties?.priceLabel).toBeUndefined();
  });

  it("prints a key about units, and leaves the pint key alone with the lens off", () => {
    const off = mapPriceLegend(
      priceLegendInput({
        experienceLens: "all",
        activeLensLabel: null,
        activeLensNoun: null,
        drinkIndexStatus: "ready",
        renderedMapState: deriveMapRenderedState(
          spoonsPubsGeoJSON({ lane: null }),
          { brass: "#b" },
          null,
        ),
      }),
    );
    expect(off.title).toBe("Pint price key and filters");
    expect(off.priceCapFilter).toBe(true);

    const on = spoonsLegend();
    expect(on.title).toBe("Spoons value key");
    expect(on.hint).toContain("not a pint price");
    expect(on.hint).toContain(SPOONS_VALUE_RESPONSIBLE_LINE);
    expect(on.rows).toEqual([
      { label: `More than ${formatUnitsLabel(MODAL_MILLIUNITS)}`, symbol: "More", tone: "green" },
      { label: "Not in the ranking", symbol: "?", tone: "grey" },
    ]);
    // No row in this key names a pound figure or a pint.
    for (const row of on.rows) {
      expect(row.label).not.toMatch(/£|pint/i);
    }
    // The disc is neutral under the lens too; the value band is on the pins.
    expect(on.cluster?.note).toContain("value band");
    expect(on.cluster?.note).not.toContain("price band");
    // The cap chips filter on pint price, so the key stops offering them.
    expect(on.priceCapFilter).toBe(false);
  });
});
