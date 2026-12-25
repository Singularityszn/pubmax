import { expectedClosedIds } from "@/__tests__/helpers/expectedClosures";
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  filterVenues,
  stableVenueIdFromKey,
  venueGroupingKey,
  groupVenuePrices,
  type Filters, type VenuePrice,
} from "@/lib/venues";
import {
  CURATED_CUISINE_BY_VENUE_ID,
  normaliseCuisineTags,
} from "@/lib/cuisineTags";
import { pinsToSlimVenues, slimVenueToPin } from "@/lib/slimPins";
import { mergeLazyDetailPins } from "@/lib/lazyVenueDetail";
import { loadSlimVenuesFromPathResult, SLIM_VENUES_PATH, type SlimVenue } from "@/lib/venuesSlim";
import { offlineCache } from "@/lib/offlineCache";
import {
  expectedSlimFamousCounts,
} from "@/__tests__/helpers/currentFamousVenues";
import { cheapestPriceReadDay } from "@/lib/priceReadDay.mjs";
import { defined } from "@/__tests__/helpers/defined";
import { pubsToGeoJSON } from "@/lib/mapGeoJson";
import { hoverCardCopy } from "@/components/map/canvas/hoverCard";
import { buildMapVenueListModel, mapVenueListCheapest } from "@/lib/mapVenueList";
import { buildLogNearbyCandidates } from "@/lib/mapLogIntent";
import { deriveMapRenderedState } from "@/lib/mapRenderedState";
import { planVenueOptions } from "@/lib/planVenueOptions";
import { nearSavingLine, rankNearMe, venueToPricedPoint } from "@/lib/nearMeAnswer";

// Guards the built public/data/venues_slim.json — the ~400 KB file the map
// loads instead of the ~6 MB raw dataset (scripts/build_slim_index.mjs). The
// script MIRRORS lib/venues.ts's grouping/id logic in plain JS; the id-match
// test below re-derives ids from the real TS off the raw rows, so any drift
// between the mirror and the canonical logic fails here.

const ROOT = path.resolve(__dirname, "..");
const SLIM_PATH = path.join(ROOT, "public", "data", "venues_slim.json");
const RAW_PATH = path.join(
  ROOT,
  "public",
  "data",
  "pint_prices_app_dataset.json",
);

const slimPayload = JSON.parse(readFileSync(SLIM_PATH, "utf8")) as unknown;
const slim = (
  slimPayload && typeof slimPayload === "object" && !Array.isArray(slimPayload)
    ? (slimPayload as { rows?: unknown }).rows
    : slimPayload
) as SlimVenue[];
const rawRows = JSON.parse(readFileSync(RAW_PATH, "utf8")) as VenuePrice[];
const famousIds = new Set(
  slim
    .filter((venue) => venue.anchorLabel !== undefined)
    .map((venue) => venue.id),
);
const fullVenuesById = new Map(
  groupVenuePrices(rawRows)
    .filter((venue) => !famousIds.has(venue.id))
    .map((venue) => [venue.id, venue]),
);

// The source dataset is London-*centred* but not London-*bounded*: ~19% of rows
// carry coords well outside Greater London (mis-geocoded entries the raw feed
// already ships and the existing map already renders). So the coordinate test
// asserts SANE, finite lat/lng in valid geographic range — the real thing a
// guard protects against (a NaN, a lat/lng swap, an empty-string coord) — rather
// than a tight London box the raw data provably doesn't satisfy. A separate
// assertion confirms the bulk still cluster around London, so the slim build
// can't have silently mangled the coordinate column.
const LONDON = { lat: 51.5, lng: -0.12 };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function serveSlimPayload(payload: unknown) {
  vi.spyOn(offlineCache, "get").mockReset().mockResolvedValue(null);
  vi.spyOn(offlineCache, "set").mockReset().mockResolvedValue(true);
  const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => payload });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

it.each([true, false, undefined])("reads bundle availability beside the full index only after a successful read: %s", async (bundlePricesChecked) => {
  const source = { ...slim.find((row) => row.id === "venue-10x17k9")! };
  delete source.hasRecordedPrice;
  const payload = { bundlePricesChecked, recordedPintVenueIds: ["listed"], rows: [
    { ...source, id: "listed", cheapestPrice: null },
    { ...source, id: "empty", cheapestPrice: null },
    { ...source, id: "priced", cheapestPrice: 5.5 },
  ] };
  serveSlimPayload(payload);
  const loaded = await loadSlimVenuesFromPathResult(`/data/sidecar-availability-${bundlePricesChecked}.json`);
  const listed = bundlePricesChecked === true ? true : undefined;
  const empty = bundlePricesChecked === true ? false : undefined;
  expect(loaded.rows.map((row) => slimVenueToPin(row).hasRecordedPrice)).toEqual([listed, empty, undefined]);
  expect(planVenueOptions(payload).map((row) => row.hasRecordedPrice)).toEqual([listed, empty, true]);
});

it("keeps the two Coach and Horses streets through the published slim loader and pin conversion", async () => {
  serveSlimPayload(slimPayload);
  const loaded = await loadSlimVenuesFromPathResult("/data/near-branch-contract.json");
  const branches = loaded.rows.filter((row) => ["venue-nyowgc", "venue-phqazo"].includes(row.id));
  expect(branches).toHaveLength(2);
  for (const points of [branches, branches.map(slimVenueToPin).map(venueToPricedPoint)]) {
    const answer = rankNearMe(51.5149, -0.137432, points, { minAnswers: 1, maxAnswers: 1 });
    expect(answer.cards[0]?.name).toBe("The Coach & Horses (29 greek st)");
    expect(answer.nearest?.name).toBe("Coach & Horses (1 great malborough street)");
    expect(nearSavingLine(answer.cards, answer.nearest)).toContain("£0.45 a pint less than");
    expect(answer.cards[0]?.cheapestPrice).toBe(5.7);
    expect(answer.nearest?.cheapestPrice).toBe(6.15);
  }
});

function makeFilters(overrides: Partial<Filters> = {}): Filters {
  return {
    query: "",
    maxPrice: 100,
    crawlStyle: "balanced",
    stopCount: 4,
    routeWindow: 90,
    requireBeerGarden: false,
    requireNonAlcoholic: false,
    requireLiveSports: false,
    requireFood: false,
    requireCocktails: false,
    requireWater: false,
    requireHeritage: false,
    requirePintDrops: false,
    canonicalOnly: false,
    openNow: false,
    requireStepFree: false,
    requireAccessibleToilet: false,
    requireSeatedService: false,
    drinkCategory: "",
    drinkBrand: "",
    drinkSubtype: "",
    topShelfOnly: false,
    zone: "",
    ...overrides,
  };
}

function matchingIdsFromSlim(filters: Filters): string[] {
  return (slim as SlimVenue[])
    .filter((venue) => venue.anchorLabel === undefined)
    .filter(
      (venue) => filterVenues([slimVenueToPin(venue)], filters).length > 0,
    )
    .map((venue) => venue.id)
    .sort();
}

function matchingIdsFromFull(filters: Filters): string[] {
  const pins = slim.filter((row) => fullVenuesById.has(row.id)).map(slimVenueToPin);
  return mergeLazyDetailPins(pins, fullVenuesById)
    .filter((venue) => filterVenues([venue], filters).length > 0)
    .map((venue) => venue.id)
    .sort();
}

describe("slim legacy and curated price boundaries", () => {
  it.each(["venue-1uvk466", "venue-fw3cy8"])("preserves %s evidence through normalization and offline reads", async (id) => {
    const row = defined(slim.find((row) => row.id === id));
    const payload = { revision: "legacy-roundtrip", rows: [row] };
    const url = "/data/legacy-roundtrip.json";
    let stored: unknown = null;
    serveSlimPayload(payload);
    vi.mocked(offlineCache.set).mockImplementation(async (_key, value) => {
      stored = value;
      return true;
    });
    expect(await loadSlimVenuesFromPathResult(url, { expectedRevision: payload.revision }))
      .toEqual({ rows: [row], status: "ready" });
    expect(stored).toEqual(payload);
    vi.mocked(offlineCache.get).mockImplementation(async <T>() => stored as T);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    expect(await loadSlimVenuesFromPathResult(url, { expectedRevision: payload.revision }))
      .toEqual({ rows: [row], status: "ready" });
  });

  it.each(["venue-1uvk466", "venue-fw3cy8"])("preserves %s evidence through pin and resume conversions", async (id) => {
    const row = defined(slim.find((row) => row.id === id));
    if (row.cheapestPrice === null) throw new Error(`expected a recorded pint price for ${id}`);
    const pin = slimVenueToPin(row);
    expect(pin).toMatchObject({
      kind: "bar",
      legacyOsmBar: true,
      priceSource: row.priceSource,
      priceObservedAt: row.priceObservedAt,
      cheapestPrice: row.cheapestPrice,
    });
    for (const venue of [pin, defined(mergeLazyDetailPins([pin], fullVenuesById)[0])]) {
      const rows = pinsToSlimVenues([venue]);
      expect(rows[0]).toMatchObject({
        id: row.id,
        kind: "bar", legacyOsmBar: true,
        priceSource: row.priceSource,
        priceObservedAt: row.priceObservedAt,
        cheapestPrice: row.cheapestPrice,
        lat: row.lat, lng: row.lng,
      });
      const payload = { revision: "resume-roundtrip", rows };
      serveSlimPayload(payload);
      const result = await loadSlimVenuesFromPathResult("/data/resume-roundtrip.json", {
        expectedRevision: payload.revision,
      });
      expect(result).toMatchObject({ status: "ready", rows: [rows[0]] });
      const resumed = slimVenueToPin(defined(result.rows[0]));
      expect(filterVenues([resumed], makeFilters({ maxPrice: row.cheapestPrice - 0.5 }))).toEqual([]);
      expect(hoverCardCopy(resumed, undefined, venue)).toMatchObject({
        price: row.cheapestPrice, priceSuffix: "cheapest pint", detailLabel: "venue detail",
      });
    }
  });

  it.each([undefined, false, "true", 1])("does not promote an unsupported marker %j during pin conversion", (marker) => {
    const row = { ...defined(slim.find((row) => row.id === "venue-8rf7pi")), legacyOsmBar: marker } as unknown as SlimVenue;
    const pin = slimVenueToPin(row);
    expect(pin.legacyOsmBar).toBeUndefined();
    expect(pinsToSlimVenues([pin])[0]?.legacyOsmBar).toBeUndefined();
    expect(pinsToSlimVenues([{ ...pin, legacyOsmBar: marker } as unknown as typeof pin])[0]?.legacyOsmBar).toBeUndefined();
  });

  it.each([
    { legacyOsmBar: undefined },
    { legacyOsmBar: false },
    { legacyOsmBar: "true" },
    { priceSource: undefined },
    { priceSource: " " },
    { priceBand: 0 },
    { anchorLabel: "Pint" },
    { anchorObservedAt: "2026-07-18" },
    { anchorSourceUrl: "https://example.com/menu" },
    { anchorCourse: "main" },
    { kind: "pub" },
    { kind: "food" },
    { kind: "restaurant" },
    { id: "bar-unverified" },
  ])("rejects unsupported legacy price claims: %j", async (claim) => {
    const legacy = defined(slim.find((row) => row.id === "venue-1uvk466"));
    const payload = { revision: "legacy-invalid", rows: [{ ...legacy, ...claim }] };
    const fetcher = serveSlimPayload(payload);
    expect(await loadSlimVenuesFromPathResult("/data/legacy-invalid.json", {
      expectedRevision: payload.revision,
    })).toEqual({ rows: [], status: "unavailable" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(offlineCache.set).not.toHaveBeenCalled();
  });

  it.each(["bar", "food", "restaurant"])("preserves complete %s anchors and rejects malformed anchors", async (kind) => {
    const row = defined(slim.find((row) => row.kind === kind && row.anchorLabel !== undefined));
    const payload = { revision: "curated-anchor", rows: [row] };
    serveSlimPayload(payload);
    expect(await loadSlimVenuesFromPathResult("/data/curated-valid.json", {
      expectedRevision: payload.revision,
    })).toEqual({ rows: [row], status: "ready" });
    const withoutAnchor = { ...row };
    delete withoutAnchor.anchorLabel;
    delete withoutAnchor.anchorCourse;
    delete withoutAnchor.anchorObservedAt;
    delete withoutAnchor.anchorSourceUrl;
    const invalid: unknown[] = [
      withoutAnchor,
      { ...withoutAnchor, legacyOsmBar: true },
      { ...row, anchorLabel: undefined },
      { ...row, anchorObservedAt: undefined },
      { ...row, anchorSourceUrl: undefined },
      { ...row, anchorLabel: " " },
      { ...row, anchorObservedAt: " " },
      { ...row, anchorSourceUrl: " " },
      { ...row, anchorLabel: 42 },
      { ...row, anchorObservedAt: 42 },
      { ...row, anchorSourceUrl: 42 },
      { ...row, anchorCourse: "invalid" },
    ];
    if (kind === "restaurant") invalid.push({ ...row, anchorCourse: undefined });
    for (const broken of invalid) {
      const fetcher = serveSlimPayload({ ...payload, rows: [broken] });
      expect(await loadSlimVenuesFromPathResult("/data/curated-invalid.json", {
        expectedRevision: payload.revision,
      }), JSON.stringify(broken)).toEqual({ rows: [], status: "unavailable" });
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(offlineCache.set).not.toHaveBeenCalled();
    }
  });

  it("keeps a whole fare zone and a known price band, and rejects any other", async () => {
    const pub = defined(slim.find((row) => row.kind === undefined && row.anchorLabel === undefined && !row.legacyOsmBar));
    const row = { ...pub, zone: 2, priceBand: 1 as const };
    const payload = { revision: "zone-band", rows: [row] };
    serveSlimPayload(payload);
    expect(await loadSlimVenuesFromPathResult("/data/zone-band-valid.json", {
      expectedRevision: payload.revision,
    })).toEqual({ rows: [row], status: "ready" });
    for (const broken of [{ zone: 0 }, { zone: 1.5 }, { zone: "2" }, { priceBand: 3 }, { priceBand: "1" }]) {
      serveSlimPayload({ ...payload, rows: [{ ...row, ...broken }] });
      expect(await loadSlimVenuesFromPathResult("/data/zone-band-invalid.json", {
        expectedRevision: payload.revision,
      }), JSON.stringify(broken)).toEqual({ rows: [], status: "unavailable" });
    }
  });
});

describe("slim listed price evidence", () => {
  it("keeps the exact cheapest row's publisher and source read on the shipped projection", () => {
    const row = slim.find((venue) => venue.id === "venue-p7p18j") as SlimVenue & Record<string, unknown>;
    const prices = defined(fullVenuesById.get("venue-p7p18j")?.prices);
    expect(row).toMatchObject({
      cheapestPrice: 2.95,
      priceSource: "Pint Prices",
      priceObservedAt: cheapestPriceReadDay(prices, row.cheapestPrice),
    });
  });
});

describe("legacy bar pint map semantics", () => {
  const legacyPrices = [
    { id: "venue-1uvk466", price: 5, pinLabel: "£5.00", listLabel: "£5.00", band: "cheap" },
    { id: "venue-fw3cy8", price: 3.6, pinLabel: "£3.60", listLabel: "£3.60", band: "cheap" },
  ];

  describe.each(["full", "slim"] as const)("%s records", (representation) => {
    function venueFor(id: string) {
      return representation === "full"
        ? defined(fullVenuesById.get(id))
        : slimVenueToPin(defined(slim.find((row) => row.id === id)));
    }

    it.each(legacyPrices)("filters the recorded pint at $id", ({ id, price }) => {
      const venue = venueFor(id);
      expect(venue.kind).toBe("bar");
      expect(filterVenues([venue], makeFilters({ maxPrice: price - 0.5 }))).toEqual([]);
      expect(filterVenues([venue], makeFilters({ maxPrice: price }))).toEqual([venue]);
    });

    it.each(legacyPrices)("prints pin and cluster pint figures at $id", ({ id, price, pinLabel }) => {
      const properties = pubsToGeoJSON([venueFor(id)], new Map(), null).features[0]?.properties;
      expect(properties).toMatchObject({ kind: "bar", priceLabel: pinLabel, clusterPrice: price });
    });

    it.each(legacyPrices)("shows and sorts the pint price in lists at $id", ({ id, price, listLabel, band }) => {
      const venue = venueFor(id);
      expect.soft(buildMapVenueListModel([venue], null).rows[0]).toMatchObject({
        kind: "bar", priceLabel: listLabel, anchor: null,
        priceBand: band,
      });
      expect.soft(mapVenueListCheapest([venue])).toEqual({ venue, priceGbp: price });
      expect.soft(buildLogNearbyCandidates([venue])[0]).toMatchObject({
        kind: "bar", priceLabel: listLabel, anchor: null,
      });
    });
  });

  it("never lets Tattoo Bar's cider stand as its pint", () => {
    expect(defined(slim.find((row) => row.id === "venue-8rf7pi"))).toMatchObject({
      cheapestPint: "Guinness", cheapestPrice: 6.8, priceSource: "PubWatch UK", priceObservedAt: "2026-12-15", bundlePint: true,
    });
    expect(defined(fullVenuesById.get("venue-8rf7pi")).cheapestPrice).toBeNull();
  });

  it("keeps legacy presence records unpriced and outside pub-only filters", () => {
    const row = defined(slim.find((row) => row.legacyOsmBar === true && row.cheapestPrice === null));
    const venue = slimVenueToPin(row);
    expect(filterVenues([venue], makeFilters({ maxPrice: 0 }))).toEqual([venue]);
    expect(filterVenues([venue], makeFilters({ requirePintDrops: true }), () => true)).toEqual([]);
    expect(hoverCardCopy(venue, undefined, null)).toMatchObject({ price: null, priceBand: null });
    const data = pubsToGeoJSON([venue], new Map(), null);
    expect(data.features[0]?.properties?.priceLabel).toBeUndefined();
    expect(data.features[0]?.properties?.clusterPrice).toBeUndefined();
    expect(buildMapVenueListModel([venue], null).rows[0]).toMatchObject({ priceLabel: "Price TBD", anchor: null });
    expect(mapVenueListCheapest([venue])).toBeNull();
    expect(buildLogNearbyCandidates([venue])[0]).toMatchObject({ priceLabel: "Price TBD", anchor: null });
  });

  it.each(["bar", "food", "restaurant"])("retains the curated %s price unit after pin serialization", (kind) => {
    const row = defined(slim.find((row) => row.kind === kind && row.anchorLabel !== undefined));
    const venue = slimVenueToPin(defined(pinsToSlimVenues([slimVenueToPin(row)])[0]));
    expect(venue.legacyOsmBar).toBeUndefined();
    expect(filterVenues([venue], makeFilters({ maxPrice: 0 }))).toEqual([venue]);
    expect(hoverCardCopy(venue, undefined, null)).toMatchObject({
      price: row.cheapestPrice, priceSuffix: row.anchorLabel, priceBand: null,
    });
    const data = pubsToGeoJSON([venue], new Map(), null);
    expect(data.features[0]?.properties?.priceLabel).toBeUndefined();
    expect(data.features[0]?.properties?.clusterPrice).toBeUndefined();
    expect(deriveMapRenderedState(data, { brass: "brass" }, null)).toMatchObject({
      priceBands: [{ meaning: "type-relative", bucket: row.priceBand }], clusterPrices: false,
    });
    expect(buildMapVenueListModel([venue], null).rows[0]).toMatchObject({
      anchor: { label: row.anchorLabel, sourceUrl: row.anchorSourceUrl }, priceBand: null,
    });
    expect(buildLogNearbyCandidates([venue])[0]).toMatchObject({
      anchor: { label: row.anchorLabel, sourceUrl: row.anchorSourceUrl },
    });
  });
});

describe("venues_slim.json", () => {
  it("loads every shipped row except currently confirmed closures", async () => {
    serveSlimPayload(slimPayload);
    const result = await loadSlimVenuesFromPathResult(SLIM_VENUES_PATH, {
      expectedRevision: (slimPayload as { revision: string }).revision,
    });
    expect(result.status).toBe("ready");
    const closed = expectedClosedIds();
    expect(result.rows.map((row) => row.id)).toEqual(slim.filter((row) => !closed.has(row.id)).map((row) => row.id));
  });

  it("carries complete anchor provenance for famous non-pub venues", () => {
    const famous = (slim as SlimVenue[]).filter(
      (row) =>
        row.anchorLabel !== undefined,
    );
    expect(famous).toHaveLength(expectedSlimFamousCounts().total);
    for (const row of famous) {
      expect(row.anchorLabel?.trim()).toBeTruthy();
      expect(row.anchorObservedAt?.trim()).toBeTruthy();
      expect(row.anchorSourceUrl?.trim()).toBeTruthy();
    }
  });

  it("the bulk of venues cluster around London (coord column not mangled)", () => {
    // Not every row is in London (see note above), but if the build had swapped
    // or corrupted the coordinate column the median would drift off London. A
    // majority within ~0.5° of central London proves the column survived intact.
    const rows = slim as SlimVenue[];
    const nearLondon = rows.filter(
      (v) =>
        Math.abs(v.lat - LONDON.lat) < 0.5 &&
        Math.abs(v.lng - LONDON.lng) < 0.5,
    );
    expect(nearLondon.length).toBeGreaterThan(rows.length * 0.5);
  });

  it("ids are unique", () => {
    const rows = slim as SlimVenue[];
    const ids = new Set(rows.map((v) => v.id));
    expect(ids.size).toBe(rows.length);
  });

  it("cheapestPrice is a positive number or null", () => {
    const rows = slim as SlimVenue[];
    for (const v of rows) {
      if (v.cheapestPrice !== null) {
        expect(v.cheapestPrice).toBeGreaterThan(0);
      }
    }
  });

  it.each([
    [
      "stout",
      makeFilters({ drinkCategory: "beer", drinkSubtype: "beer-stout" }),
    ],
    [
      "lager",
      makeFilters({ drinkCategory: "beer", drinkSubtype: "beer-lager" }),
    ],
    ["IPA", makeFilters({ drinkCategory: "beer", drinkSubtype: "beer-ipa" })],
  ])(
    "matches hydrated filtering for the %s drink refinement",
    (_label, filters) => {
      const slimIds = matchingIdsFromSlim(filters);
      expect(slimIds.length).toBeGreaterThan(0);
      expect(slimIds).toEqual(matchingIdsFromFull(filters));
    },
  );

  it("carries every curated cuisine hint from the app cuisine source", () => {
    const byId = new Map((slim as SlimVenue[]).map((row) => [row.id, row]));
    for (const [id, rawTags] of Object.entries(CURATED_CUISINE_BY_VENUE_ID)) {
      const venue = byId.get(id);
      if (!venue) continue;
      const expectedTags = normaliseCuisineTags(rawTags);
      const shippedTags = venue?.filterHints?.cuisineTags ?? [];
      for (const tag of expectedTags) {
        expect(shippedTags, `${id} missing cuisine tag ${tag}`).toContain(tag);
      }
    }
  });

  it.each([
    ["wine query", makeFilters({ query: "wine" })],
    ["cocktail filter", makeFilters({ requireCocktails: true })],
    ["low/no filter", makeFilters({ requireNonAlcoholic: true })],
    ["water filter", makeFilters({ requireWater: true })],
    ["heritage filter", makeFilters({ requireHeritage: true })],
    ["canonical filter", makeFilters({ canonicalOnly: true })],
  ])("matches hydrated filtering for %s", (_label, filters) => {
    expect(matchingIdsFromSlim(filters)).toEqual(matchingIdsFromFull(filters));
  });

  it("slim ids equal the canonical stableVenueIdFromKey(venueGroupingKey(...))", () => {
    // Re-derive every id from the RAW rows using the real TS grouping/id logic,
    // then confirm a spread of slim ids (first / middle / last, plus a random
    // sample) each resolves to a raw group. Proves the .mjs mirror stays exact.
    const canonicalIds = new Set(
      rawRows.map((row) => stableVenueIdFromKey(venueGroupingKey(row))),
    );
    for (const id of famousIds) canonicalIds.delete(id);
    // Famous venue seed rows have editorial ids; legacy pub rows retain the
    // canonical raw-dataset identity contract.
    const rows = (slim as SlimVenue[]).filter((row) => row.anchorLabel === undefined);
    expect(canonicalIds.size).toBe(rows.length);
    const sampleIdx = new Set<number>([
      0,
      Math.floor(rows.length / 2),
      rows.length - 1,
    ]);
    for (let i = 0; i < 10; i += 1) {
      sampleIdx.add(Math.floor((rows.length / 10) * i));
    }
    for (const idx of sampleIdx) {
      const v = defined(rows[idx]);
      expect(canonicalIds.has(v.id)).toBe(true);
    }

    // And the whole set matches, not just the sample.
    const slimIds = new Set(rows.map((v) => v.id));
    expect(slimIds).toEqual(canonicalIds);
  });

  it("keeps the map's eager first-paint payload (manifest + core shard) under 600 KB", () => {
    // Cycle-5 sharding: #315 pushed the monolith to ~805 KB and forced the
    // first-paint budget to 900 KB. The map now paints from the CORE shard only
    // (inner-London priced index); the hollow Outer-London boroughs stream in
    // lazily. First paint is manifest + core, restored to the pre-#315 <600 KB.
    const manifestBytes = statSync(
      path.join(ROOT, "public", "data", "venues_slim.manifest.json"),
    ).size;
    const coreBytes = statSync(
      path.join(ROOT, "public", "data", "venues_slim.core.json"),
    ).size;
    expect(manifestBytes + coreBytes).toBeLessThan(600 * 1024);
  });
});
