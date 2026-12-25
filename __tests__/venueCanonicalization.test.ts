import { describe, it, expect } from "vitest";

import {
  canonicalizeDataset,
  mergeAliasMaps,
  namesLikelySamePub,
  stableVenueIdFromKey,
  venueGroupingKey,
} from "@/scripts/lib/venueCanonicalization.mjs";
import {
  groupVenuePrices,
  stableVenueIdFromKey as tsStableVenueIdFromKey,
  venueGroupingKey as tsVenueGroupingKey,
  type VenuePrice,
} from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

// A row factory mirroring __tests__/venues.test.ts so canonicalized rows can be
// fed straight into groupVenuePrices for the regression assertion.
function makeRow(overrides: Partial<VenuePrice> = {}): VenuePrice {
  return {
    app_price_id: "",
    pub_name: "The Test Arms",
    pint_name: "Lager",
    price_gbp: 6,
    price_text: "",
    address: "1 Test Street",
    latitude: 51.5,
    longitude: -0.1,
    boroughs_visible: "",
    boroughs_raw_embedded_non_anomaly: "",
    boroughs_raw_embedded_site_anomaly: "",
    primary_borough: "Camden",
    rank_visible_borough: "",
    estimated_average_price_text: "",
    pub_url: "",
    constructed_pub_url: "",
    borough_urls: "",
    website: "",
    booking_link: "",
    image_url: "",
    description: "",
    comment: "",
    food: "",
    cocktails: "",
    beer_garden: "",
    live_sports: "",
    live_music: "",
    pub_quiz: "",
    darts: "",
    pool: "",
    happy_hour: "",
    karaoke: "",
    cool: "",
    source_datasets: "",
    source_row_count: 1,
    has_visible_borough_row: false,
    has_raw_embedded_map_row: false,
    has_individual_pub_page_row: false,
    is_clean_canonical_app_row: true,
    data_quality_notes: "",
    ...overrides,
  };
}

// The verified real-world duplicate pair: the same Stoke Newington pub carried
// twice — a seed record and a Wetherspoons-directory record — with different
// addresses, geocodes and price sets.
const ROCHESTER_SEED = makeRow({
  app_price_id: "app_price_001091",
  pub_name: "The Rochester Castle",
  pint_name: "BUD LIGHT",
  price_gbp: 2.09, // the source row says £1.99, which is out of the pint band; this test is about the merge
  address: "143-145 Stoke Newington High Street, , Stoke Newington, England",
  latitude: 51.561,
  longitude: -0.073976,
  primary_borough: "Hackney",
  source_datasets: "canonical_borough_leaderboard_enriched|borough_embedded_map_data_raw",
});
const ROCHESTER_SPOONS = makeRow({
  app_price_id: "app_price_001099",
  pub_name: "The Rochester Castle - JD Wetherspoon",
  pint_name: "BUD LIGHT",
  price_gbp: 2.43,
  address: "143-145 Stoke Newington High St, London N16 0NY, UK",
  latitude: 51.5609,
  longitude: -0.074042,
  primary_borough: "Hackney",
  source_datasets:
    "canonical_borough_leaderboard_enriched|borough_embedded_map_data_raw|individual_pub_page",
});

describe("canonicalizeDataset — Rochester Castle merge", () => {
  it("merges the pair into the clean-named canonical id with an alias", () => {
    const seedKey = venueGroupingKey(ROCHESTER_SEED);
    const spoonsKey = venueGroupingKey(ROCHESTER_SPOONS);
    const seedId = stableVenueIdFromKey(seedKey);
    const spoonsId = stableVenueIdFromKey(spoonsKey);
    expect(seedId).not.toBe(spoonsId); // two identities before canonicalization

    const { rows, aliases, stats } = canonicalizeDataset([ROCHESTER_SEED, ROCHESTER_SPOONS]);

    // The clean seed name (no operator suffix) wins as canonical.
    expect(aliases).toEqual({ [spoonsId]: seedId });
    expect(stats.duplicateClusters).toBe(1);
    expect(stats.mergedRecords).toBe(1);
    expect(stats.venueIdentitiesAfter).toBe(1);

    // Both rows now carry the canonical identity fields...
    expect(rows.every((r) => r.pub_name === "The Rochester Castle")).toBe(true);
    expect(rows.every((r) => r.latitude === 51.561 && r.longitude === -0.073976)).toBe(true);
    // ...but each keeps its own price + provenance (no averaging, no invention).
    const prices = rows.map((r) => r.price_gbp).sort((a, b) => (a ?? 0) - (b ?? 0));
    expect(prices).toEqual([2.09, 2.43]);
    const spoonsRow = rows.find((r) => r.app_price_id === "app_price_001099")!;
    expect(spoonsRow.source_datasets).toContain("individual_pub_page");
    expect(spoonsRow.price_gbp).toBe(2.43);
  });

  it("regression: grouping the canonicalized rows yields ONE venue, never two", () => {
    const { rows } = canonicalizeDataset([ROCHESTER_SEED, ROCHESTER_SPOONS]);
    const venues = groupVenuePrices(rows);

    expect(venues).toHaveLength(1);
    const ids = venues.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length); // no two entries share a canonical id
    expect(defined(venues[0]).name).toBe("The Rochester Castle");
    expect(defined(venues[0]).cheapestPrice).toBe(2.43); // one Bud Light price: on a same-day tie the dearer stands
    expect(defined(venues[0]).prices).toHaveLength(2); // both price rows preserved
  });
});

describe("canonicalizeDataset — safety guards", () => {
  it("does not merge an unverified Moon on the Square record 177 m away", () => {
    const spoons = makeRow({
      pub_name: "The Moon on the Square - JD Wetherspoon",
      address: "Unit 31, The Centre, Feltham, TW13 4AU",
      latitude: 51.4452, longitude: -0.411801,
    });
    const osm = makeRow({
      pub_name: "The Moon on the Square",
      address: "30, High Street, Feltham, TW13 4AU",
      latitude: 51.4464358, longitude: -0.4101685, price_gbp: null,
    });
    expect(canonicalizeDataset([spoons, osm]).aliases).toEqual({});
  });

  it("joins a verified pair past the fuzzy radius, and only that pair", () => {
    // Both rows as committed: 52.6 m apart, beyond the 45 m fuzzy radius.
    const kept = makeRow({
      pub_name: "The Trafalgar",
      address: "Park Row, London SE10 9NW",
      latitude: 51.4841, longitude: -0.0041379, price_gbp: 8.4,
    });
    const wikipedia = makeRow({
      pub_name: "Trafalgar Tavern",
      address: "Greenwich, Greater London",
      latitude: 51.484565, longitude: -0.004274, price_gbp: null,
    });
    expect(stableVenueIdFromKey(venueGroupingKey(kept))).toBe("venue-1lj3hj4");
    expect(stableVenueIdFromKey(venueGroupingKey(wikipedia))).toBe("venue-1clnw4x");
    expect(canonicalizeDataset([wikipedia, kept]).aliases).toEqual({ "venue-1clnw4x": "venue-1lj3hj4" });
    // The same two names at the same distance are not joined for anyone else.
    const elsewhere = canonicalizeDataset([
      { ...kept, address: "1 Other Road, London E1 1AA" },
      { ...wikipedia, address: "1 Other Road, London E1 1AA" },
    ]);
    expect(elsewhere.aliases).toEqual({});
  });

  it("does NOT merge same-named pubs with conflicting postcodes (bad coords)", () => {
    // Two "Coach & Horses" mis-geocoded within 100 m but in different postcode
    // areas (Soho W1D vs Rickmansworth WD3) — genuinely distinct pubs.
    const soho = makeRow({
      pub_name: "The Coach & Horses",
      address: "29 Greek St, London W1D 5DH",
      latitude: 51.5133,
      longitude: -0.130129,
    });
    const rickmansworth = makeRow({
      pub_name: "The Coach & Horses",
      address: "Rickmansworth WD3 1ER",
      latitude: 51.5139,
      longitude: -0.129688,
    });
    const { aliases, stats } = canonicalizeDataset([soho, rickmansworth]);
    expect(aliases).toEqual({});
    expect(stats.duplicateClusters).toBe(0);
  });

  it("does NOT merge same-named pubs more than 100 m apart", () => {
    const a = makeRow({ pub_name: "The Crown", latitude: 51.5, longitude: -0.1 });
    const b = makeRow({ pub_name: "The Crown", latitude: 51.52, longitude: -0.1 }); // ~2.2 km
    const { aliases, stats } = canonicalizeDataset([a, b]);
    expect(aliases).toEqual({});
    expect(stats.duplicateClusters).toBe(0);
  });

  it("does NOT transitively collapse an A-B-C chain when the endpoints exceed 100 m", () => {
    // A-B (~89 m) and B-C (~89 m) individually satisfy the merge predicate, but
    // A-C (~178 m) does not — single-link clustering must not chain all three
    // into one merged identity via B; C must stay a distinct venue.
    const a = makeRow({ pub_name: "The Anchor", latitude: 51.5, longitude: -0.1 });
    const b = makeRow({ pub_name: "The Anchor", latitude: 51.5008, longitude: -0.1 });
    const c = makeRow({ pub_name: "The Anchor", latitude: 51.5016, longitude: -0.1 });
    const cId = stableVenueIdFromKey(venueGroupingKey(c));

    const { aliases, stats } = canonicalizeDataset([a, b, c]);

    // At most the A-B pair merges; C is never folded into that cluster.
    expect(stats.duplicateClusters).toBeLessThanOrEqual(1);
    expect(Object.keys(aliases)).not.toContain(cId);
    expect(Object.values(aliases)).not.toContain(cId);
  });
});

describe("canonicalizeDataset — postcode-bridge over-merge guard", () => {
  it("does NOT chain two postcode-conflicting records via a postcode-less bridge", () => {
    // Same normalized name, all within 100 m of each other. A (N16) and C (W1D)
    // have conflicting outward codes, so they are genuinely distinct pubs; B
    // carries no postcode. Pairwise A-B and B-C each satisfy looksSamePub (a
    // missing postcode never blocks), so a single-link/bridge cluster would
    // wrongly fold A, B and C together. The cluster-wide guard must keep the
    // two conflicting postcodes from ever landing in the same merged identity.
    const a = makeRow({
      pub_name: "The Bell",
      address: "1 Bell St, London N16 0NY",
      latitude: 51.5,
      longitude: -0.1,
    });
    const b = makeRow({
      pub_name: "The Bell",
      address: "1 Bell St, England",
      latitude: 51.5001,
      longitude: -0.1,
    });
    const c = makeRow({
      pub_name: "The Bell",
      address: "1 Bell St, London W1D 5DH",
      latitude: 51.5002,
      longitude: -0.1,
    });
    const aId = stableVenueIdFromKey(venueGroupingKey(a));
    const cId = stableVenueIdFromKey(venueGroupingKey(c));

    const { aliases } = canonicalizeDataset([a, b, c]);

    // The two conflicting-postcode records must never share a canonical id.
    const resolve = (id: string) => aliases[id] ?? id;
    expect(resolve(aId)).not.toBe(resolve(cId));
  });
});

describe("namesLikelySamePub + significantNameTokens", () => {
  it("rejects two distinct pubs sharing a locality but differing in type word", () => {
    // The real false-merge from the dataset: "New Cross Inn" and "The New Cross
    // House" are different pubs — neither full token set contains the other.
    expect(namesLikelySamePub("new cross inn", "new cross house")).toBe(false);
  });
});

describe("canonicalizeDataset — coordinate-drift + matching-ish name dedupe", () => {
  // The exact repro coverage-lane filed: an existing canonical priced venue and
  // an imported seed of the SAME pub whose coords drift ~56 m and round to a
  // different 4-dp key, slipping past a rounded-coord dedup and doubling the pin.
  const MOON_CANONICAL = makeRow({
    app_price_id: "app_price_moon_canon",
    pub_name: "The Moon on the Hill - JD Wetherspoon",
    price_gbp: 2.49,
    address: "373-375 Station Rd, Harrow HA1 2AW, UK",
    latitude: 51.5794,
    longitude: -0.3342,
    primary_borough: "Harrow",
    source_datasets: "canonical_borough_leaderboard_enriched|individual_pub_page",
  });
  const MOON_SEED = makeRow({
    app_price_id: "app_price_moon_seed",
    pub_name: "The Moon on the Hill",
    price_gbp: null,
    address: "Harrow, Greater London",
    latitude: 51.5795,
    longitude: -0.335,
    primary_borough: "Harrow",
    source_datasets: "outer_london_osm",
  });

  it("collapses the Moon on the Hill drift-duplicate into ONE venue", () => {
    const seedId = stableVenueIdFromKey(venueGroupingKey(MOON_SEED));
    const canonId = stableVenueIdFromKey(venueGroupingKey(MOON_CANONICAL));
    expect(seedId).not.toBe(canonId); // two identities before canonicalization

    const { aliases, stats, rows } = canonicalizeDataset([MOON_CANONICAL, MOON_SEED]);
    expect(stats.duplicateClusters).toBe(1);
    expect(stats.mergedRecords).toBe(1);
    expect(stats.venueIdentitiesAfter).toBe(1);
    // The clean, operator-suffix-free name wins as canonical (rule #1: never
    // surface "- JD Wetherspoon" as the pub name), so the suffixed record folds
    // onto the seed's clean identity — one venue either way.
    expect(aliases).toEqual({ [canonId]: seedId });
    expect(rows.every((r) => r.pub_name === "The Moon on the Hill")).toBe(true);
    // Both price rows survive untouched — the £2.49 canonical price is never lost
    // just because the unpriced seed row supplied the winning name.
    expect(rows.map((r) => r.price_gbp).sort()).toEqual([2.49, null]);
  });

  it("does NOT fuzzy-merge a matching-ish name that is FAR apart", () => {
    // Same names as above but ~1 km apart — beyond the tight fuzzy radius.
    const a = makeRow({ pub_name: "The Kings Head", latitude: 51.41, longitude: -0.3, price_gbp: 4.8 });
    const b = makeRow({ pub_name: "Kings Head Tavern", latitude: 51.419, longitude: -0.3, price_gbp: null });
    const { stats } = canonicalizeDataset([a, b]);
    expect(stats.duplicateClusters).toBe(0);
  });

  it("does NOT fuzzy-merge two distinct nearby pubs sharing one generic-stripped token", () => {
    // "The Bell" and "The Bell and Crown" 20 m apart are different pubs.
    const bell = makeRow({ pub_name: "The Bell", latitude: 51.5, longitude: -0.1, price_gbp: 5 });
    const bellCrown = makeRow({
      pub_name: "The Bell and Crown",
      latitude: 51.50018,
      longitude: -0.1,
      price_gbp: 5,
    });
    const { stats } = canonicalizeDataset([bell, bellCrown]);
    expect(stats.duplicateClusters).toBe(0);
  });

  it("does NOT fuzzy-bridge two conflicting postcodes via a matching-ish name", () => {
    // Near-name, ~20 m apart, but N16 vs W1D — genuinely distinct pubs.
    const a = makeRow({
      pub_name: "Kings Head",
      address: "1 High St, London N16 0NY",
      latitude: 51.5,
      longitude: -0.1,
      price_gbp: 4,
    });
    const b = makeRow({
      pub_name: "Kings Head Tavern",
      address: "1 High St, London W1D 5DH",
      latitude: 51.50018,
      longitude: -0.1,
      price_gbp: null,
    });
    const aId = stableVenueIdFromKey(venueGroupingKey(a));
    const bId = stableVenueIdFromKey(venueGroupingKey(b));
    const { aliases } = canonicalizeDataset([a, b]);
    const resolve = (id: string) => aliases[id] ?? id;
    expect(resolve(aId)).not.toBe(resolve(bId));
  });
});

describe("mergeAliasMaps — alias-prune with cycle detection", () => {
  it("drops a mapping that rebases into a cycle rather than persist it", () => {
    // Prior: a -> b. This run: b -> a (canonical choice flipped). Naively
    // spreading both maps would leave a live cycle (a -> b -> a); the prior
    // mapping must be dropped instead of poisoning alias resolution.
    const merged = mergeAliasMaps({ a: "b" }, { b: "a" });
    expect(merged).toEqual({ b: "a" });
  });

  it("flattens a prior-only chain to its terminal id (single-hop resolve)", () => {
    // b -> a -> c in history; both must resolve straight to terminal c so a
    // single-hop lookup (lib/venueAliases.ts) never lands on a non-terminal id.
    expect(mergeAliasMaps({ b: "a", a: "c" }, {})).toEqual({ b: "c", a: "c" });
  });
});

// scripts/lib/venueCanonicalization.mjs's venueGroupingKey/stableVenueIdFromKey
// are a manually-mirrored copy of lib/venues.ts's (plain-Node scripts can't
// import the .ts runtime module). If the two implementations ever drift —
// e.g. a new field folded into one side's key but not the other's —
// canonicalization/validate-data would silently pass while runtime grouping
// computes a DIFFERENT venue identity, defeating the whole guarantee without
// erroring anywhere. This test fuzzes both implementations across varied
// inputs (including edge cases: mixed case, extra whitespace, unicode,
// boundary coordinates) and fails the moment they disagree, so a future
// one-sided edit is caught here instead of shipping silently.
describe("venueGroupingKey / stableVenueIdFromKey — parity with lib/venues.ts", () => {
  const cases: Array<Partial<VenuePrice>> = [
    {},
    { pub_name: "  The   ROCHESTER Castle  ", address: "12 High St" },
    { pub_name: "café münchen", address: "Straße 1, München" },
    { pub_name: "The Crown", latitude: 0, longitude: 0 },
    { pub_name: "The Crown", latitude: -51.5, longitude: 179.999999 },
    { pub_name: "", address: "" },
    { pub_name: "UPPER-Case-Pub", address: "Tab\tSeparated\nAddress" },
    { latitude: 51.500001, longitude: -0.099999 },
    { latitude: 51.5000049, longitude: -0.0999949 }, // rounds differently at 5dp boundary
  ];

  it.each(cases)("matches for row %#", (overrides) => {
    const row = makeRow(overrides);

    const scriptsKey = venueGroupingKey(row);
    const libKey = tsVenueGroupingKey(row);
    expect(scriptsKey).toBe(libKey);

    const scriptsId = stableVenueIdFromKey(scriptsKey);
    const libId = tsStableVenueIdFromKey(libKey);
    expect(scriptsId).toBe(libId);
  });
});
