import { describe, expect, it } from "vitest";

import {
  buildCheapestHunt,
  bundleHuntPints,
  bundlePintCities,
  huntCityPints,
  huntPlaceResolver,
  huntPriceIsCorroborated,
  huntRowNamesItsDrink,
  londonHuntPints,
  type HuntPint,
  type HuntPlaceSources,
} from "@/lib/cheapestHunt";
import { listEnabledCities } from "@/lib/cities";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { Venue } from "@/lib/venues";

// THE CHEAPEST PINT WE CAN FIND HAS ONE OWNER (captain decisions 2 and 3,
// 1 Nov 2026). These are the laws it keeps: an estimate never wins, a row with
// no date or no publisher never wins, a half or a bar the public cannot walk
// into never wins, every city on the map gets a row (priced or honestly
// empty), and London's dearest pint is read from our London pub list alone.


it("carries the exact London row that supplied the selected publisher", () => {
  const pub = londonVenue("venue-lon1", "The Listed Lion", 4.5);
  const original = pub.prices[0]!;
  pub.prices = [
    { ...original, pub_url: "", pint_name: "Wrong equal-price beer" },
    { ...original, pint_name: "Selected lager", pub_url: "https://winner.example/menu" },
    { ...original, pint_name: "Other equal-price beer", pub_url: "https://other.example/menu" },
  ];
  expect(londonHuntPints([pub])[0]).toMatchObject({
    drinkLabel: "Selected lager",
    servingSize: "pint",
    publisher: { label: "winner.example", url: "https://winner.example/menu" },
    observedOn: "2026-10-02",
  });
});

function londonVenue(
  id: string,
  name: string,
  price: number | null,
  {
    pubUrl = "https://www.pint-prices.com/pub/x",
    readAt = "2026-10-02T11:48:33+00:00",
    pintName = "JAIPUR",
    // The pub's own page on the price site showed this row, unless a test
    // says otherwise (scripts/build_app_dataset.py).
    ownPage = true,
    notes = "",
  } = {},
): Venue {
  return {
    id,
    name,
    address: "1 Test Street",
    latitude: 51.5,
    longitude: -0.1,
    primaryBorough: "Southwark",
    visibleBoroughs: ["Southwark"],
    prices: [
      {
        app_price_id: id,
        pub_name: name,
        pint_name: pintName,
        price_gbp: price,
        price_text: price === null ? "" : `£${price}`,
        address: "1 Test Street",
        latitude: 51.5,
        longitude: -0.1,
        pub_url: pubUrl,
        scraped_at_values: readAt,
        has_individual_pub_page_row: ownPage,
        data_quality_notes: notes,
      } as Venue["prices"][number],
    ],
    cheapestPrice: price,
    cheapestPint: pintName,
    averagePrice: price,
    hasStory: false,
  } as Venue;
}

function row(overrides: Partial<UkPriceBundleRow> = {}): UkPriceBundleRow {
  return {
    venueId: "venue-uk-n1",
    name: "The Test Arms",
    category: "beer",
    priceGbp: 3,
    lane: "site-harvest",
    standing: "listed",
    sourceUrl: "https://testarms.co.uk/drinks",
    publisher: "testarms.co.uk",
    observedAt: "2026-10-01T10:00:00.000Z",
    basis: null,
    sampleSize: null,
    // A row that names its drink, so it clears the headline bar unless a test
    // says otherwise.
    drinkLabel: "Pale Ale",
    ...overrides,
  };
}

/** The Enid Street Tavern shape (18 Oct 2026): beer, £2, no label, no serving. */
function unnamedRow(overrides: Partial<UkPriceBundleRow> = {}): UkPriceBundleRow {
  const bare = row({ priceGbp: 2, ...overrides });
  delete bare.drinkLabel;
  return bare;
}

function byVenue(rows: UkPriceBundleRow[]): Map<string, UkPriceBundleRow[]> {
  const map = new Map<string, UkPriceBundleRow[]>();
  for (const entry of rows) map.set(entry.venueId, [...(map.get(entry.venueId) ?? []), entry]);
  return map;
}

const SOURCES: HuntPlaceSources = {
  londonPubs: new Map([["venue-lon1", { name: "The Listed Lion", address: "1 Test Street, London, SE1 1AA" }]]),
  basePubs: new Map([
    // Inside Manchester's box (lib/cityBounds.mjs).
    ["venue-uk-n1", { name: "The Test Arms", address: "1 Test Street, Manchester", lat: 53.48, lng: -2.24 }],
    // Edinburgh: on no city map of ours.
    ["venue-uk-n2", { name: "The Far Inn", address: "2 Far Road, Edinburgh", lat: 55.9533, lng: -3.1883 }],
    // Bermondsey, inside London's box: where the Enid Street row came from.
    ["venue-uk-n5", { name: "Enid Street Tavern", address: "Enid Street, London", lat: 51.4973, lng: -0.0716 }],
    // Camden, inside London's box: Simmons, read off the Shoreditch page.
    ["venue-uk-w225442612", { name: "Simmons", address: "Camden High Street, London, NW1 7JE", lat: 51.5347, lng: -0.1392 }],
  ]),
};

const placeOf = huntPlaceResolver(SOURCES);

function bundle(rows: UkPriceBundleRow[]): HuntPint[] {
  return bundleHuntPints(byVenue(rows), placeOf);
}

it("carries the bundle's selected equal-price row with its own source and serving", () => {
  const pints = bundle([
    row({ drinkLabel: "Older beer", sourceUrl: "https://old.example/menu", publisher: "Old", observedAt: "2026-09-01T10:00:00.000Z" }),
    row({ drinkLabel: "Selected lager", servingSize: "568ml", sourceUrl: "https://winner.example/menu", publisher: "Winner", observedAt: "2026-10-02T10:00:00.000Z" }),
    row({ drinkLabel: "Other beer", sourceUrl: "https://other.example/menu", publisher: "Other", observedAt: "2026-10-02T10:00:00.000Z" }),
  ]);
  expect(pints[0]).toMatchObject({ drinkLabel: "Selected lager", servingSize: "568ml", publisher: { label: "Winner", url: "https://winner.example/menu" }, observedOn: "2026-10-02" });
});

describe("what may win a cheapest line", () => {
  it("never lets an estimate win, however cheap", () => {
    const pints = bundle([
      row({ standing: "estimate", lane: "estimate", priceGbp: 1, basis: "london_borough:southwark", sampleSize: 40, sourceUrl: null, publisher: null }),
      row({ venueId: "venue-uk-n2", name: "The Far Inn", standing: "estimate", lane: "estimate", priceGbp: 0.5, basis: "x", sampleSize: 12, sourceUrl: null, publisher: null }),
      row({ priceGbp: 4.2 }),
    ]);
    expect(pints.map((pint) => [pint.venueId, pint.priceGbp, pint.standing])).toEqual([["venue-uk-n1", 4.2, "listed"]]);
    expect(buildCheapestHunt(pints).britain?.priceGbp).toBe(4.2);
  });

  it("never lets a row with no publisher or no read day win", () => {
    expect(bundle([row({ publisher: null, priceGbp: 3.5 })])).toEqual([]);
    expect(bundle([row({ publisher: "   ", priceGbp: 3.5 })])).toEqual([]);
    expect(bundle([row({ observedAt: "not a day", priceGbp: 3.5 })])).toEqual([]);
    expect(bundle([row({ sourceUrl: null, priceGbp: 3.5 })])).toEqual([]);
    expect(bundle([row({ observedAt: "2024-06-01T10:00:00.000Z", priceGbp: 3.5 })])).toMatchObject([{ priceGbp: 3.5 }]);
  });

  it("never lets a half, a third or a bottle stand for a pint, and never scales one", () => {
    const pints = bundle([
      row({ drinkLabel: "1/2 Pint Lager", priceGbp: 1.8 }),
      row({ drinkLabel: "Neck Oil half", priceGbp: 1.85 }),
      row({ servingSize: "half", drinkLabel: "Pale", priceGbp: 1.9 }),
      row({ servingSize: "Btl", drinkLabel: "Peroni", priceGbp: 1.95 }),
      row({ drinkLabel: "Peroni 330ml", priceGbp: 1.98 }),
      row({ drinkLabel: "Pale Ale bottle", priceGbp: 1.99 }),
      row({ drinkLabel: "Half Moon IPA", priceGbp: 4.4 }),
    ]);
    // "Half Moon IPA" is a beer's name, not a measure, so it stands at its own figure.
    expect(pints.map((pint) => pint.priceGbp)).toEqual([4.4]);
  });

  it("keeps explicit non-pint servings out of London's hunt", () => {
    const half = londonVenue("venue-lon2", "The Test Arms", 2);
    half.prices[0]!.measure = "half";
    const bottle = londonVenue("venue-lon3", "The Test Inn", 2.1, { pintName: "Peroni 330ml" });
    expect(londonHuntPints([half, bottle])).toEqual([]);
  });

  it("does not rank a superseded London price against its own listed pint", () => {
    const pub = londonVenue("venue-lon1", "The Test Arms", 2.9);
    const menu = row({ venueId: pub.id, priceGbp: 4.19, drinkLabel: "Guinness", servingSize: "unknown" });
    expect(londonHuntPints([pub])).toHaveLength(1);
    expect(londonHuntPints([pub], undefined, new Map([[pub.id, [menu]]]))).toEqual([]);
    expect(londonHuntPints([pub], undefined, new Map([[pub.id, [{ ...menu, servingSize: "half" }]]]))).toHaveLength(1);
  });

  it("never names a bar the public cannot walk into", () => {
    expect(bundle([row({ name: "Students' Union Bar", priceGbp: 1.2 })])).toEqual([]);
    expect(londonHuntPints([londonVenue("venue-lon9", "Railway Club", 1.1)])).toEqual([]);
  });

  it("reads the London list the way the landing's pub card does: listed, published and dated, however old", () => {
    const pints = londonHuntPints(
      [
        londonVenue("venue-lon1", "The Listed Lion", 2.09),
        londonVenue("venue-lon2", "No Publisher Arms", 1.5, { pubUrl: "" }),
        londonVenue("venue-lon3", "No Read Day Tavern", 1.6, { readAt: "" }),
        londonVenue("venue-lon4", "The Stale Stag", 1.7, { readAt: "2024-01-01T00:00:00+00:00" }),
        londonVenue("venue-lon5", "The Dry Dock", null),
      ],
    );
    expect(pints).toEqual([
      {
        venueId: "venue-lon1",
        pubName: "The Listed Lion",
        cityId: "london",
        placeName: "London",
        priceGbp: 2.09,
        drinkLabel: "JAIPUR",
        servingSize: "pint",
        publisher: { label: "Pint Prices", url: "https://www.pint-prices.com/pub/x" },
        observedOn: "2026-10-02",
        standing: "listed",
        lane: "london-list",
        mapHref: "/map?sel=venue-lon1",
      },
      {
        venueId: "venue-lon4",
        pubName: "The Stale Stag",
        cityId: "london",
        placeName: "London",
        priceGbp: 1.7,
        drinkLabel: "JAIPUR",
        servingSize: "pint",
        publisher: { label: "Pint Prices", url: "https://www.pint-prices.com/pub/x" },
        observedOn: "2024-01-01",
        standing: "listed",
        lane: "london-list",
        mapHref: "/map?sel=venue-lon4",
      },
    ]);
  });
});

// THE HEADLINE BAR: a winner names its drink. The first build crowned Enid
// Street Tavern's £2.00 taplist "beer" (read 18 Oct 2026), a row with no label
// and no serving from a harvest whose other labels read "/" and "13.0% (".
describe("the headline bar: a winner names its drink", () => {
  it("never lets the Enid Street row shape win: beer, £2, no label, no serving", () => {
    const pints = bundle([
      unnamedRow({ venueId: "venue-uk-n5", name: "Enid Street Tavern" }),
      row({ priceGbp: 3.4, drinkLabel: "Neck Oil" }),
    ]);
    expect(pints.map((pint) => [pint.pubName, pint.priceGbp])).toEqual([["The Test Arms", 3.4]]);
    expect(buildCheapestHunt(pints).britain).toMatchObject({ pubName: "The Test Arms", priceGbp: 3.4 });
  });

  it("lets a labelled pint win, and a stated pint serving win with no label", () => {
    expect(bundle([row({ priceGbp: 2.6, drinkLabel: "Cruzcampo" })]).map((pint) => pint.priceGbp)).toEqual([2.6]);
    expect(bundle([unnamedRow({ priceGbp: 2.7, servingSize: "pint" })]).map((pint) => pint.priceGbp)).toEqual([2.7]);
    expect(bundle([unnamedRow({ priceGbp: 2.8, servingSize: "568ml" })]).map((pint) => pint.priceGbp)).toEqual([2.8]);
  });

  it("reads punctuation and ABV fragments as no name at all", () => {
    for (const drinkLabel of ["/", "13.0% (", "11.0% (", "  ", "4,5 % -"]) {
      expect(huntRowNamesItsDrink({ drinkLabel }), drinkLabel).toBe(false);
      expect(bundle([row({ priceGbp: 1.5, drinkLabel })]), drinkLabel).toEqual([]);
    }
    for (const drinkLabel of ["Pint of Beer", "IPA", "John Smith’s", "Shenanigans Lager 4.0%"]) {
      expect(huntRowNamesItsDrink({ drinkLabel }), drinkLabel).toBe(true);
    }
    expect(huntRowNamesItsDrink({ servingSize: "half" })).toBe(false);
    expect(huntRowNamesItsDrink({})).toBe(false);
  });

  it("asks the London list's own row to name its pint, and holds out one that names none", () => {
    const pints = londonHuntPints(
      [
        londonVenue("venue-lon1", "The Listed Lion", 2.09),
        londonVenue("venue-lon2", "The Nameless", 1.5, { pintName: "" }),
        londonVenue("venue-lon3", "The Fraction", 1.6, { pintName: "13.0% (" }),
        londonVenue("venue-lon4", "The Half Measure", 1.7, { pintName: "1/2 Lager" }),
      ],
    );
    expect(pints.map((pint) => pint.pubName)).toEqual(["The Listed Lion"]);
  });

  it("keeps a city that holds only unnamed prices off the empty line, without crowning it", () => {
    const rows = [unnamedRow({ venueId: "venue-oxf-abc123", name: "The Unnamed Oxford" })];
    expect(bundle(rows)).toEqual([]);
    const unnamed = new Set(bundlePintCities(byVenue(rows), placeOf).map(({ cityId }) => cityId));
    expect([...unnamed]).toEqual(["oxford"]);
    const hunt = buildCheapestHunt([], unnamed);
    const oxford = hunt.cities.find((city) => city.cityId === "oxford");
    expect(oxford).toMatchObject({ pint: null, unnamedPricesHeld: true });
    expect(hunt.cities.find((city) => city.cityId === "bath")).toMatchObject({ pint: null, unnamedPricesHeld: false });
  });

  it("does not crown a named price when the venue displays a cheaper unnamed price", () => {
    const rows = [
      unnamedRow({ venueId: "venue-oxf-abc123", name: "The Unnamed Oxford", priceGbp: 3 }),
      row({ venueId: "venue-oxf-abc123", name: "The Unnamed Oxford", priceGbp: 4 }),
    ];
    const hunt = buildCheapestHunt(bundle(rows), new Set(bundlePintCities(byVenue(rows), placeOf).map(({ cityId }) => cityId)));
    expect(hunt.cities.find((city) => city.cityId === "oxford"))
      .toMatchObject({ pint: null, unnamedPricesHeld: true });
  });

  it("keeps an old London price visible", () => {
    const pub = londonVenue("venue-lon1", "The Listed Lion", 4.5, { readAt: "2026-04-12T10:00:00Z" });
    expect(londonHuntPints([pub])).toMatchObject([{ priceGbp: 4.5 }]);
  });

  it("uses the displayed listing instead of a cheaper old confirmation", () => {
    const listed = row({ priceGbp: 6, observedAt: "2026-11-11" });
    const confirmed = row({ standing: "confirmed", priceGbp: 4, observedAt: "2026-04-12" });
    expect(bundle([confirmed, listed])).toMatchObject([{ priceGbp: 6 }]);
  });

  it("keeps recorded city prices visible when they are old", () => {
    const expired = row({ venueId: "venue-dur-13qgu6k", name: "The Bishops' Mill", priceGbp: 4.02, publisher: "Guinndex", observedAt: "2026-04-12" });
    const current = row({ venueId: "venue-dur-18i38pg", name: "Market Tavern", priceGbp: 5.85, publisher: "Guinndex", observedAt: "2026-11-11" });
    const durham = (rows: UkPriceBundleRow[]) =>
      buildCheapestHunt(bundleHuntPints(byVenue(rows), placeOf), new Set(bundlePintCities(byVenue(rows), placeOf).map(({ cityId }) => cityId)))
        .cities.find((city) => city.cityId === "durham");
    expect(durham([expired, current])?.pint).toMatchObject({ venueId: expired.venueId, priceGbp: 4.02 });
    expect(durham([expired])).toMatchObject({ pint: { priceGbp: 4.02 }, unnamedPricesHeld: false });
  });

  it("never lets a students' union bar win a city", () => {
    const pints = bundle([
      row({ venueId: "venue-bhm-xbhlre", name: "Eagle & Ball by BCUSU", priceGbp: 2.5, drinkLabel: "Carling" }),
      row({ venueId: "venue-bhm-1kho5a7", name: "The Botanist Gas Street Basin", priceGbp: 4.95, drinkLabel: "Pint of Pravha" }),
    ]);
    const birmingham = buildCheapestHunt(pints).cities.find((city) => city.cityId === "birmingham");
    expect(birmingham?.pint).toMatchObject({ pubName: "The Botanist Gas Street Basin", priceGbp: 4.95 });
  });
});

// THE SECOND HEADLINE BAR: the price was seen at this pub. On 1 Nov 2026 the
// hero quoted £2.09 for Jaipur at J.J. Moon's, Tooting, a row the price site's
// own pub page never showed, and Birmingham's row quoted The Botanist's
// Barnsley page for its Gas Street Basin branch.
describe("the second headline bar: the price was seen at this pub", () => {
  const TOOTING_NOTES =
    "raw_embedded_includes_site_anomaly_borough|not_visible_in_borough_leaderboard|not_found_on_individual_pub_page_extract";

  it("never lets the Tooting row shape win: raw map only, never on the pub's own page", () => {
    const pints = londonHuntPints(
      [
        londonVenue("venue-o98nz5", "J.J. Moon's", 2.09, {
          pintName: "Jaipur",
          pubUrl: "https://www.pint-prices.com/pub/Tooting%20Broadway/J.J.%20Moons",
          ownPage: false,
          notes: TOOTING_NOTES,
        }),
        londonVenue("venue-cbqtvi", "The Corroborated Moon", 2.43, { pintName: "Bud Light" }),
      ],
    );
    expect(pints.map((pint) => [pint.pubName, pint.priceGbp])).toEqual([["The Corroborated Moon", 2.43]]);
    expect(buildCheapestHunt(pints).britain).toMatchObject({ pubName: "The Corroborated Moon", priceGbp: 2.43 });
  });

  it("lets a row the pub's own page showed win, or one read off the pub's own website", () => {
    const ownSite = "https://tattoo-bar.co.uk/menu";
    const pints = londonHuntPints(
      [
        londonVenue("venue-lon1", "The Listed Lion", 3.2),
        londonVenue("venue-lon2", "Tattoo Bar", 6, {
          pintName: "Camden Hells",
          pubUrl: ownSite,
          ownPage: false,
          notes: `outer_london_osm|sourced|price:first_party_web|${ownSite}|observed=2026-07-18`,
        }),
      ],
    );
    expect(pints.map((pint) => pint.pubName)).toEqual(["The Listed Lion", "Tattoo Bar"]);
  });

  it("refuses a London row whose notes say the pub's own page never showed it, whatever its flag says", () => {
    expect(
      huntPriceIsCorroborated({
        lane: "london-list",
        row: { has_individual_pub_page_row: true, data_quality_notes: TOOTING_NOTES, pub_url: "https://www.pint-prices.com/pub/x" },
      }),
    ).toBe(false);
    expect(
      huntPriceIsCorroborated({
        lane: "london-list",
        row: { has_individual_pub_page_row: false, data_quality_notes: "", pub_url: "https://www.pint-prices.com/pub/x" },
      }),
    ).toBe(false);
  });

  it("never lets a source naming another branch win a city", () => {
    const pints = bundle([
      row({
        venueId: "venue-bhm-1kho5a7",
        name: "The Botanist Gas Street Basin",
        priceGbp: 4.95,
        drinkLabel: "Pint of Pravha or Aspall Cyder",
        sourceUrl: "https://thebotanist.uk.com/locations/barnsley/whats-on",
        publisher: "thebotanist.uk.com",
      }),
      row({
        venueId: "venue-bhm-abc123",
        name: "The Brum Tap",
        priceGbp: 5.2,
        drinkLabel: "Brum Bitter",
        sourceUrl: "https://brumtap.co.uk/drinks",
        publisher: "brumtap.co.uk",
      }),
    ]);
    const birmingham = buildCheapestHunt(pints).cities.find((city) => city.cityId === "birmingham");
    expect(birmingham?.pint).toMatchObject({ pubName: "The Brum Tap", priceGbp: 5.2 });
  });

  it("reads a branch in the source URL against the pub's name, city and address", () => {
    const pub = (name: string, placeName: string, address: string | null = null) => ({ name, placeName, address });
    const check = (sourceUrl: string, of: ReturnType<typeof pub>) =>
      huntPriceIsCorroborated({ lane: "uk-bundle", sourceUrl, pub: of });
    const botanist = pub("The Botanist Gas Street Basin", "Birmingham");
    expect(check("https://thebotanist.uk.com/locations/barnsley/whats-on", botanist)).toBe(false);
    expect(check("https://thebotanist.uk.com/locations/birmingham/whats-on", botanist)).toBe(true);
    expect(check("https://thebotanist.uk.com/locations/gas-street-basin/menu", botanist)).toBe(true);
    // A URL that names no branch is the pub's own site.
    expect(check("https://www.thescolthead.co.uk/drinks-menu", pub("The Scolt Head", "London"))).toBe(true);
    expect(check("https://www.thesouthern.co.uk/wp-content/uploads/sites/5/2026/05/Drink.pdf", pub("The Southern", "Edinburgh"))).toBe(true);
    // A chain's region then its pub: the pub's own name answers.
    expect(check("https://www.greeneking.co.uk/pubs/west-midlands/the-brum-tap/", pub("The Brum Tap", "Birmingham"))).toBe(true);
    // Simmons in Camden, read off the Shoreditch page.
    const simmons = pub("Simmons", "London", "Camden High Street, London, NW1 7JE");
    expect(check("https://www.simmonsbar.co.uk/venues/shoreditch-cocktail-bar/", simmons)).toBe(false);
    expect(check("https://www.simmonsbar.co.uk/venues/camden-cocktail-bar/", simmons)).toBe(true);
    expect(huntPriceIsCorroborated({ lane: "uk-bundle", sourceUrl: null, pub: simmons })).toBe(false);
  });

  it("holds the Simmons row out through the lane, by the base pub's own address", () => {
    expect(
      bundle([
        row({
          venueId: "venue-uk-w225442612",
          name: "Simmons",
          priceGbp: 4,
          drinkLabel: "Peroni",
          sourceUrl: "https://www.simmonsbar.co.uk/venues/shoreditch-cocktail-bar/",
          publisher: "simmonsbar.co.uk",
        }),
      ]),
    ).toEqual([]);
  });
});

describe("where a pint is", () => {
  it("places a base pub by its own point, inside a map city and nowhere else", () => {
    const pints = bundle([
      row({ priceGbp: 3.1 }),
      row({ venueId: "venue-uk-n5", name: "Enid Street Tavern", priceGbp: 4.6, drinkLabel: "Lager" }),
      // Edinburgh is on no city map of ours, so this pub is not placed at all.
      row({ venueId: "venue-uk-n2", name: "The Far Inn", priceGbp: 2.5 }),
      // A base pub the catalogue does not know is not placed either.
      row({ venueId: "venue-uk-n9", name: "The Unknown", priceGbp: 0.9 }),
    ]);
    const where = Object.fromEntries(pints.map((pint) => [pint.pubName, [pint.cityId, pint.placeName]]));
    expect(where).toEqual({
      "The Test Arms": ["manchester", "Manchester"],
      "Enid Street Tavern": ["london", "London"],
    });
    // A base pub opens on the map at its own point, so the map can find it.
    expect(pints.find((pint) => pint.pubName === "The Test Arms")?.mapHref).toBe(
      "/map?sel=venue-uk-n1&at=53.4800,-2.2400",
    );
  });

  it("names a curated pub's city from its id, and a nameless London row from our pub list", () => {
    const pints = bundle([
      row({ venueId: "venue-bhm-abc123", name: "The Brum Tap", priceGbp: 3.5 }),
      row({ venueId: "venue-lon1", name: null, lane: "drink-price-update", publisher: "The Listed Lion, official website", priceGbp: 4 }),
    ]);
    expect(pints.map((pint) => [pint.pubName, pint.cityId, pint.mapHref])).toEqual([
      ["The Brum Tap", "birmingham", "/map/birmingham?sel=venue-bhm-abc123"],
      ["The Listed Lion", "london", "/map?sel=venue-lon1"],
    ]);
  });

});

describe("a city's list", () => {
  const TOOTING_NOTES =
    "raw_embedded_includes_site_anomaly_borough|not_visible_in_borough_leaderboard|not_found_on_individual_pub_page_extract";
  const london = londonHuntPints(
    [
      londonVenue("venue-o98nz5", "J.J. Moon's", 2.09, {
        pubUrl: "https://www.pint-prices.com/pub/Tooting%20Broadway/J.J.%20Moons",
        ownPage: false,
        notes: TOOTING_NOTES,
      }),
      londonVenue("venue-qall4d", "The Moon on the Hill", 2.43, { readAt: "2026-09-02T10:00:00+00:00" }),
      londonVenue("venue-cbqtvi", "J.J. Moon's", 2.43),
      londonVenue("venue-lon1", "The Listed Lion", 2.43),
      londonVenue("venue-lon2", "The Middle Mile", 5.2),
    ],
  );
  // The bundle knows The Middle Mile too, cheaper: one pint per pub, its cheaper claim.
  const pints = [...london, ...bundle([row({ venueId: "venue-lon2", name: "The Middle Mile", priceGbp: 3.6 })])];

  it("lists one pint per pub in the hunt's order: price, freshest read, name, id", () => {
    expect(huntCityPints(pints, "london").map((pint) => [pint.venueId, pint.priceGbp])).toEqual([
      ["venue-cbqtvi", 2.43],
      ["venue-lon1", 2.43],
      ["venue-qall4d", 2.43],
      ["venue-lon2", 3.6],
    ]);
  });

  it("opens on the pub the city's row names, and never on a row the bars hold out", () => {
    const list = huntCityPints(pints, "london");
    const londonRow = buildCheapestHunt(pints).cities.find((city) => city.cityId === "london");
    expect(list[0]).toEqual(londonRow?.pint);
    expect(list.map((pint) => pint.priceGbp)).not.toContain(2.09);
  });

  it("holds no other city's pints", () => {
    expect(huntCityPints(pints, "manchester")).toEqual([]);
  });
});

describe("the hunt", () => {
  const london = londonHuntPints(
    [
      londonVenue("venue-lon1", "The Listed Lion", 2.09),
      londonVenue("venue-lon2", "The Dear Duke", 9.5),
      londonVenue("venue-lon3", "The Middle Mile", 5.2),
    ],
  );
  const uk = bundle([
    row({ priceGbp: 3.1 }),
    row({ venueId: "venue-uk-n2", name: "The Far Inn", priceGbp: 2.5 }),
    row({ venueId: "venue-bhm-abc123", name: "The Brum Tap", priceGbp: 2.09, observedAt: "2026-10-20T10:00:00.000Z" }),
    // A bundle "beer" line dearer than anything on our London list: the press
    // card must never quote it (an £11 fish-finger line did exactly this).
    row({ venueId: "venue-lon3", name: "The Middle Mile", priceGbp: 11 }),
  ]);
  const hunt = buildCheapestHunt([...london, ...uk]);

  it("finds the cheapest pint in Britain, the freshest read winning a tie", () => {
    expect(hunt.britain).toMatchObject({ pubName: "The Brum Tap", priceGbp: 2.09, observedOn: "2026-10-20" });
  });

  it("gives every city on the map a row, and an empty one its own price door", () => {
    expect(hunt.cities.map((city) => city.cityId)).toEqual(listEnabledCities().map((city) => city.id));
    const byCity = Object.fromEntries(hunt.cities.map((city) => [city.cityId, city]));
    expect(byCity.london?.pint).toMatchObject({ pubName: "The Listed Lion", priceGbp: 2.09 });
    expect(byCity.manchester?.pint).toMatchObject({ pubName: "The Test Arms", priceGbp: 3.1 });
    expect(byCity.birmingham?.pint).toMatchObject({ pubName: "The Brum Tap" });
    expect(byCity.bath?.pint).toBeNull();
    expect(byCity.bath?.logHref).toBe("/map/bath?log=1");
    expect(byCity.london?.logHref).toBe("/map?log=1");
  });

  it("names no pub outside every map city, in the hero or in a row of its own", () => {
    expect(hunt).not.toHaveProperty("elsewhere");
    expect(hunt.cities.some((city) => city.pint?.pubName === "The Far Inn")).toBe(false);
  });

  // The Bell Inn's "(red bull + Jägermeister) Baby Guinness" (£2.20, 1 Nov
  // 2026) was cheaper than every city winner and named a drink, so it cleared
  // the headline bar. Only the rows the page names may reach the front door.
  it("never lets an unplaced row win the hero, however cheap", () => {
    const unplaced: HuntPint = {
      venueId: "venue-uk-w343053676",
      pubName: "The Bell Inn",
      cityId: null,
      placeName: "St Pauls Road",
      priceGbp: 1.2,
      publisher: { label: "the-bellinn.com", url: "https://the-bellinn.com/drinks" },
      observedOn: "2026-10-30",
      standing: "listed",
      lane: "uk-bundle",
      mapHref: "/map?sel=venue-uk-w343053676" as HuntPint["mapHref"],
    };
    const withUnplaced = buildCheapestHunt([...london, ...uk, unplaced]);
    expect(withUnplaced.britain).toMatchObject({ pubName: "The Brum Tap", priceGbp: 2.09 });
    expect(withUnplaced.britain?.cityId).not.toBeNull();
    expect(withUnplaced.cities.some((city) => city.pint?.venueId === unplaced.venueId)).toBe(false);
    expect(buildCheapestHunt([unplaced]).britain).toBeNull();
  });

  it("reads London's dearest pint from our London pub list alone", () => {
    expect(hunt.londonDearest).toMatchObject({ pubName: "The Dear Duke", priceGbp: 9.5, lane: "london-list" });
  });

  it("holds one pint per pub, its cheaper claim, when both lanes know it", () => {
    const both = buildCheapestHunt([
      ...londonHuntPints([londonVenue("venue-lon1", "The Listed Lion", 4.5)]),
      ...bundle([row({ venueId: "venue-lon1", name: "The Listed Lion", priceGbp: 3.9 })]),
    ]);
    expect(both.cities.find((city) => city.cityId === "london")?.pint).toMatchObject({
      priceGbp: 3.9,
      lane: "uk-bundle",
    });
  });

  it("names nobody when nothing may win, and still lists every city as empty", () => {
    const empty = buildCheapestHunt([]);
    expect(empty.britain).toBeNull();
    expect(empty.londonDearest).toBeNull();
    expect(empty.cities.every((city) => city.pint === null)).toBe(true);
  });
});

// "The cheapest pint in London" named Good Companion, Borehamwood (6 Dec 2026):
// inside London's map box, in Hertfordshire.
describe("a London claim is a pub in a London borough", () => {
  const BOREHAMWOOD = { lat: 51.6567, lng: -0.2745 };
  // A stand-in for the borough boundaries: everything south of Barnet's edge.
  const inLondon = (lat: number) => lat < 51.65;
  const sources: HuntPlaceSources = {
    londonPubs: new Map([
      ["venue-lon1", { name: "The Listed Lion", address: "1 Test Street, London", lat: 51.5, lng: -0.1 }],
      ["venue-lon9", { name: "The Pennsylvanian", address: "High Street, Rickmansworth", lat: 51.66, lng: -0.47 }],
    ]),
    basePubs: new Map([
      ["venue-uk-n9", { name: "Good Companion", address: "133 Shenley Rd, Borehamwood", ...BOREHAMWOOD }],
      ["venue-uk-n5", { name: "Enid Street Tavern", address: "Enid Street, London", lat: 51.4973, lng: -0.0716 }],
    ]),
    inLondon,
  };

  it("places no pub that stands outside every borough, from either list", () => {
    const pints = bundleHuntPints(
      byVenue([
        row({ venueId: "venue-uk-n9", name: "Good Companion", priceGbp: 2 }),
        row({ venueId: "venue-lon9", name: "The Pennsylvanian", priceGbp: 2.9 }),
        row({ venueId: "venue-uk-n5", name: "Enid Street Tavern", priceGbp: 3.4 }),
        row({ venueId: "venue-lon1", name: "The Listed Lion", priceGbp: 3.9 }),
      ]),
      huntPlaceResolver(sources),
    );
    expect(pints.map((pint) => pint.pubName)).toEqual(["Enid Street Tavern", "The Listed Lion"]);
    expect(buildCheapestHunt(pints).cities.find((city) => city.cityId === "london")?.pint?.pubName).toBe("Enid Street Tavern");
  });

  it("holds the London list to the same rule", () => {
    const outside = { ...londonVenue("venue-lon9", "The Pennsylvanian", 2.9), latitude: 51.66, longitude: -0.47 };
    expect(londonHuntPints([outside, londonVenue("venue-lon1", "The Listed Lion", 3.9)], inLondon).map((pint) => pint.pubName)).toEqual(["The Listed Lion"]);
  });
});

it("ranks an unrecorded beer serving and excludes misleading labels", () => {
  const entries = [
    row({ drinkLabel: "Pale Ale", servingSize: "unknown", priceGbp: 4 }),
    row({ drinkLabel: "/", servingSize: "unknown", priceGbp: 2 }),
    row({ drinkLabel: "Now", servingSize: "unknown", priceGbp: 2.1 }),
    row({ drinkLabel: "Copenhagen, Denmark", servingSize: "unknown", priceGbp: 2.2 }),
    row({ drinkLabel: "0% Peroni", servingSize: "unknown", priceGbp: 2.3 }),
    row({ drinkLabel: "Pale Ale half", servingSize: "unknown", priceGbp: 2.4 }),
  ];
  expect(bundle(entries)).toEqual([expect.objectContaining({ drinkLabel: "Pale Ale", priceGbp: 4, servingSize: "pint" })]);
});

it("does not crown an unnamed beer without a recorded serving", () => {
  expect(bundle([unnamedRow({priceGbp: 2.99, servingSize: "unknown"})])).toEqual([]);
});

it("keeps a pint named by the source label without a drink name", () => {
  expect(bundle([row({drinkLabel: "Pint", servingSize: undefined, priceGbp: 6.5})])).toMatchObject([{ priceGbp: 6.5 }]);
});
