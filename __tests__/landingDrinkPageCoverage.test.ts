import { readFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { BEERS } from "@/lib/beers";
import { seedCrawlState } from "@/lib/crawlSeed";
import { DEFAULT_DRINK_LANE, activeDrinkLane } from "@/lib/drinkLanes";
import {
  DRINK_BRAND_LANDING_CATALOG,
  DRINK_BRAND_LANDING_PUBLICATION_FLOOR,
  buildDrinkBrandLanding,
} from "@/lib/drinkBrandLanding";
import { loadDrinkBrandLandings } from "@/lib/drinkBrandLanding.server";
import { DRINK_BRANDS } from "@/lib/drinkBrands";
import { isMapLensDrinkCategory } from "@/lib/drinks";
import { filterMapVenues } from "@/lib/filterMapVenues";
import { filtersForDrinkPriceLens } from "@/lib/mapExperienceLens";
import { pricedLandingMapHref } from "@/lib/pricedLanding";
import { mapDrinkLensSelection } from "@/lib/pubMap";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { slimVenuesToPins } from "@/lib/slimPins";
import type { SlimVenue } from "@/lib/venuesSlim";
import { groupVenuePrices, type Venue, type VenuePrice } from "@/lib/venues";

// The drink-brand catalogue and map arrival must agree with the published
// pages. A canonical draught-pint name has a slug, but its page appears only
// when the existing publication floor is met.

const DATASET_FILE = path.join(process.cwd(), "public", "data", "pint_prices_app_dataset.json");
const SLIM_FILE = path.join(process.cwd(), "public", "data", "venues_slim.json");

function priceRow(venueId: string, pintName: string, price: number): VenuePrice {
  return {
    app_price_id: `${venueId}-${pintName}`,
    pub_name: `Pub ${venueId}`,
    pint_name: pintName,
    price_gbp: price,
    price_text: `£${price}`,
    address: "1 Test Street",
    latitude: 51.5,
    longitude: -0.1,
    boroughs_visible: "City of London",
    boroughs_raw_embedded_non_anomaly: "",
    boroughs_raw_embedded_site_anomaly: "",
    primary_borough: "City of London",
    rank_visible_borough: "",
    estimated_average_price_text: "",
    pub_url: "https://www.pint-prices.com/pub/x",
    scraped_at_values: "2026-07-03",
    constructed_pub_url: "",
    borough_urls: "",
    website: "",
    booking_link: "",
    image_url: "",
    description: "",
    comment: "",
    source_row_count: 1,
    has_visible_borough_row: true,
    has_raw_embedded_map_row: false,
    has_individual_pub_page_row: false,
  } as VenuePrice;
}

function pub(id: string, pintName: string, price: number): Venue {
  return {
    id,
    name: `Pub ${id}`,
    address: "1 Test Street",
    latitude: 51.5,
    longitude: -0.1,
    primaryBorough: "City of London",
    kind: "pub",
    prices: [priceRow(id, pintName, price)],
    cheapestPrice: price,
    cheapestPint: pintName,
    averagePrice: price,
    hasStory: false,
    latestContributorPrice: null,
    latestContributorAt: null,
    amenities: {
      food: false, cocktails: false, beerGarden: false, liveSports: false, liveMusic: false,
      pubQuiz: false, darts: false, pool: false, happyHour: false, karaoke: false, nonAlcoholic: false,
    },
    website: "",
    bookingLink: "",
  } as Venue;
}

describe("every canonical draught pint has a drink-brand slug", () => {
  it("keeps every canonical draught pint in the landing catalogue, lens brands first", () => {
    const ids = DRINK_BRAND_LANDING_CATALOG.map((brand) => brand.id);
    for (const beer of BEERS) {
      expect(ids, `${beer.id} is nameable by the card but unknown to /drink`).toContain(beer.id);
    }
    // The lens catalogue keeps its order and its aliases; lib/beers.ts only
    // fills what it lacks, so no published page changes its rows.
    expect(ids.slice(0, DRINK_BRANDS.beer.length)).toEqual(DRINK_BRANDS.beer.map((b) => b.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("does not link a pint the page's own matcher would not list", () => {
    // The Hells crowd sits outside Zone 1, so the card falls to the pale ale.
    const sutton = { name: "Sutton", lat: 51.3596, lng: -0.1913, zone: 5 };
    const crowd = Array.from({ length: DRINK_BRAND_LANDING_PUBLICATION_FLOOR }, (_, i) => ({
      ...pub(`venue-hells-${i}`, "CAMDEN HELLS", 5.5),
      latitude: sutton.lat,
      longitude: sutton.lng,
    }));
    const paleAle = pub("venue-pale", "CAMDEN PALE ALE", 5.2);
    const venues = [paleAle, ...crowd];

    expect(buildDrinkBrandLanding("camden-hells", venues)?.rows.map((row) => row.venueId)).not.toContain(
      "venue-pale",
    );

  });

  it("publishes /drink/pravha from the shipped dataset", async () => {
    const raw = JSON.parse(await readFile(DATASET_FILE, "utf8")) as VenuePrice[];
    const venues = groupVenuePrices(raw);

    const pravha = buildDrinkBrandLanding("pravha", venues);
    expect(pravha).not.toBeNull();
    expect(pravha!.totalPricedVenues).toBeGreaterThanOrEqual(DRINK_BRAND_LANDING_PUBLICATION_FLOOR);

    const published = (await loadDrinkBrandLandings()).map((landing) => landing.slug);
    expect(published).toContain("pravha");

  });
});

// Astra plan lane 1.5, second half. A published page's primary action is
// `/map?brand=<slug>`, and the arrival has to show that brand's pubs. Deciding
// the brand is not enough: the map paints SLIM pins, which carry no price rows,
// so a brand the filter cannot see on a pin empties the map instead of
// repricing it.
//
// public/data/venues_slim.json is the generated artifact the map actually
// fetches, so the fence reads it and runs the real pin pipeline over it.
async function londonMapPins(): Promise<Venue[]> {
  const payload = JSON.parse(await readFile(SLIM_FILE, "utf8")) as unknown;
  const rows = (rowsFromSlimPayload(payload) ?? []) as SlimVenue[];
  return slimVenuesToPins(rows);
}

// The filters PubMap hands filterMapVenues for this arrival: the URL seed,
// then the drink-price lens, which stands brand refinements down for a
// non-beer lens and leaves them alone for beer.
function arrivalFilters(brandSlug: string) {
  const href = pricedLandingMapHref({ brandSlug });
  const seeded = seedCrawlState(href.slice(href.indexOf("?")));
  const { mapDrinkLensCategory } = mapDrinkLensSelection({
    drinkCategory: seeded.filters.drinkCategory,
    experienceLens: "all",
    isMapLensDrinkCategory,
    activeDrinkLane,
    defaultDrinkLane: DEFAULT_DRINK_LANE,
  });
  return {
    seeded,
    effective: filtersForDrinkPriceLens(seeded.filters, mapDrinkLensCategory),
  };
}

describe("the map arrival every published drink page offers", () => {
  it("shows that brand's pubs, for every page the shipped dataset publishes", async () => {
    const pins = await londonMapPins();
    expect(pins.length).toBeGreaterThan(0);

    for (const { slug, brandLabel } of await loadDrinkBrandLandings()) {
      const { seeded, effective } = arrivalFilters(slug);
      expect(seeded.filters.drinkBrand, `${brandLabel} arrives on an unrepriced map`).toBe(slug);

      const shown = filterMapVenues(pins, effective, () => false);
      expect(shown.length, `${brandLabel} arrives on an empty map`).toBeGreaterThan(0);
    }
  });

  it("narrows the map rather than passing every pin through", async () => {
    // A brand filter that matched everything would satisfy the count above
    // without repricing anything.
    const pins = await londonMapPins();
    const shown = filterMapVenues(pins, arrivalFilters("pravha").effective, () => false);

    expect(shown.length).toBeLessThan(pins.length);
    for (const pin of shown) {
      expect(pin.filterHints?.drinkText ?? "").toContain("pravha");
    }
  });

  it("seeds the favourite pint from a bare beer deep-link", () => {
    // The same condition PubMap reads to seed favoritePint from the URL.
    const seeded = seedCrawlState("?brand=pravha");
    expect(seeded.filters.drinkCategory === "beer" && seeded.filters.drinkBrand).toBe("pravha");
  });

  it("keeps the lens catalogue in front, so its own aliases still decide", () => {
    // camden-hells is in BOTH catalogues; the lens row owns the id.
    const seeded = seedCrawlState("?brand=camden-hells");
    expect(seeded.filters.drinkBrand).toBe("camden-hells");
    expect(seeded.filters.drinkCategory).toBe("beer");
    // A non-beer lens brand keeps its own category rather than becoming a beer.
    expect(seedCrawlState("?brand=sipsmith").filters.drinkCategory).toBe("gin");
  });
});
