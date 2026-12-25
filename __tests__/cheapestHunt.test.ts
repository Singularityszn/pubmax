import { describe, expect, it } from "vitest";

import {
  buildCheapestHunt,
  bundleHuntPints,
  huntPlaceResolver,
  londonHuntPints,
  type HuntPint,
  type HuntPlaceSources,
} from "@/lib/cheapestHunt";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { Venue } from "@/lib/venues";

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

  it("uses the displayed listing instead of a cheaper old confirmation", () => {
    const listed = row({ priceGbp: 6, observedAt: "2026-11-11" });
    const confirmed = row({ standing: "confirmed", priceGbp: 4, observedAt: "2026-04-12" });
    expect(bundle([confirmed, listed])).toMatchObject([{ priceGbp: 6 }]);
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
});
