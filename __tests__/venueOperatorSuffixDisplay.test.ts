// A reader never sees "- JD Wetherspoon" as a pub's name, and nothing that
// reads the dataset's own name breaks because of it. lib/venueDisplay.ts owns
// the display rule; lib/venueOperatorSuffix.mjs is the one pattern the
// canonicalizer and the display share.
import { describe, expect, it } from "vitest";

import { cleanVenueName, reviewedVenueAddress } from "@/lib/curatedVenueName.mjs";
import { slimVenueToPin } from "@/lib/slimPins";
import { venueMenuLookupKeys } from "@/lib/venueMenu";
import {
  groupVenuePrices,
  stableVenueIdFromKey,
  venueGroupingKey,
  type VenuePrice,
} from "@/lib/venues";
import type { SlimVenue } from "@/lib/venuesSlim";
import { defined } from "@/__tests__/helpers/defined";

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

// The only record of this pub carries the suffix: no clean sibling to prefer.
const MOON_ON_THE_HILL = makeRow({
  pub_name: "The Moon on the Hill - JD Wetherspoon",
  pint_name: "Bud Light",
  price_gbp: 2.49,
  address: "373-375 Station Rd, Harrow HA1 2AW, UK",
  latitude: 51.5794,
  longitude: -0.3342,
  primary_borough: "Harrow",
});

describe("a suffixed pub with no clean sibling", () => {
  it("displays clean while its id is still derived from the dataset's name", () => {
    const venue = defined(groupVenuePrices([MOON_ON_THE_HILL])[0]);
    expect(venue.name).toBe("The Moon on the Hill");
    expect(venue.sourceName).toBe("The Moon on the Hill - JD Wetherspoon");
    // The id is the one every stored drop, plan and save already holds.
    expect(venue.id).toBe(stableVenueIdFromKey(venueGroupingKey(MOON_ON_THE_HILL)));
    expect(venue.id).not.toBe(
      stableVenueIdFromKey(venueGroupingKey({ ...MOON_ON_THE_HILL, pub_name: "The Moon on the Hill" })),
    );
    // The price row keeps its raw name for chain detection and keyed updates.
    expect(defined(venue.prices[0]).pub_name).toBe("The Moon on the Hill - JD Wetherspoon");
  });

  it("keys a drink update by the name the dataset files", () => {
    const venue = defined(groupVenuePrices([MOON_ON_THE_HILL])[0]);
    const withoutPrices = { ...venue, prices: [] };
    expect(venueMenuLookupKeys(withoutPrices)).toContain(
      "the moon on the hill - jd wetherspoon|373-375 station rd, harrow ha1 2aw, uk|51.57940|-0.33420",
    );
  });
});

describe("a slim pin", () => {
  const slim: SlimVenue = {
    id: "venue-1pf9vt5",
    name: "The Furze Wren - JD Wetherspoon",
    lat: 51.4568,
    lng: 0.146512,
    cheapestPrice: 2.59,
    borough: "Bexley",
    filterHints: {
      searchText:
        "the furze wren - jd wetherspoon broadway square, bexleyheath da6 7dy, uk bexley",
      amenities: { food: true, cocktails: false, beerGarden: false, liveSports: false, nonAlcoholic: false },
      curation: { nearWater: false, hasStory: false },
      canonical: true,
    },
  };

  it("keeps its id, shows the clean name and still reads its address", () => {
    const pin = slimVenueToPin(slim);
    expect(pin.id).toBe("venue-1pf9vt5");
    expect(pin.name).toBe("The Furze Wren");
    expect(pin.sourceName).toBe("The Furze Wren - JD Wetherspoon");
    expect(pin.address).toBe("broadway square, bexleyheath da6 7dy, uk");
  });
});

// A curated name collected with its web page title reads as the pub's name.
// lib/curatedVenueName.mjs owns the rule. The build and the detail path show
// it, and validate-data fails a shipped name that still reads like a title.

describe("cleanVenueName", () => {
  it("never cuts away the words that say a bar is not public", () => {
    // The name is the only access evidence: the public rankings and plans read it.
    expect(cleanVenueName("The Three Tuns - LSE Student Union")).toBe("The Three Tuns - LSE Student Union");
    expect(cleanVenueName("The Crown | Members Club")).toBe("The Crown | Members Club");
  });

  it("shows a reviewed rename only for its own curated id and former label", () => {
    expect(cleanVenueName("Kings Arms (Mayfair)", "venue-64ymvx")).toBe("Three Jolly Butchers");
    expect(cleanVenueName("Colonies (Victoria)", "venue-ra82d1")).toBe("The Pineapple");
    expect(cleanVenueName("Three Jolly Butchers", "venue-64ymvx")).toBe("Three Jolly Butchers");
    expect(cleanVenueName("The Pineapple", "venue-ra82d1")).toBe("The Pineapple");
    expect(cleanVenueName("Kings Arms (Mayfair)")).toBe("Kings Arms (Mayfair)");
    expect(cleanVenueName("Kings Arms (Mayfair)", "venue-ra82d1")).toBe("Kings Arms (Mayfair)");
    expect(cleanVenueName("Colonies (Victoria)", "venue-other")).toBe("Colonies (Victoria)");
    expect(cleanVenueName("Kings Arms", "venue-64ymvx")).toBe("Kings Arms");
    expect(cleanVenueName("The Kings Arms (Mayfair)", "venue-64ymvx")).toBe("The Kings Arms (Mayfair)");
    expect(cleanVenueName("Colonies", "venue-ra82d1")).toBe("Colonies");
  });
});

describe("reviewedVenueAddress", () => {
  it("leaves every other combination as it was", () => {
    expect(reviewedVenueAddress("13 Broadway, E15 4BQ", "venue-o6mz8c", "King Edward VII, Stratford")).toBe(
      "13 Broadway, E15 4BQ",
    );
    expect(reviewedVenueAddress("2 Shepherd MArket, W1J 7QA", "venue-ra82d1", "Kings Arms (Mayfair)")).toBe(
      "2 Shepherd MArket, W1J 7QA",
    );
    expect(reviewedVenueAddress("2 Shepherd MArket, W1J 7QA", undefined, "Kings Arms (Mayfair)")).toBe(
      "2 Shepherd MArket, W1J 7QA",
    );
    expect(reviewedVenueAddress("2 Shepherd MArket, W1J 7QA", "venue-64ymvx", "Three Jolly Butchers")).toBe(
      "2 Shepherd MArket, W1J 7QA",
    );
    expect(reviewedVenueAddress("25 Wilfred Street, SWE1 6PR", "venue-ra82d1", "Kings Arms (Mayfair)")).toBe(
      "25 Wilfred Street, SWE1 6PR",
    );
    expect(reviewedVenueAddress("3 Shepherd Market, W1J 7QA", "venue-64ymvx", "Kings Arms (Mayfair)")).toBe(
      "3 Shepherd Market, W1J 7QA",
    );
    expect(reviewedVenueAddress("25 Wilfred Street, SW1E 6PR", "venue-ra82d1", "Colonies (Victoria)")).toBe(
      "25 Wilfred Street, SW1E 6PR",
    );
    expect(reviewedVenueAddress("504, Holloway Road, London, N7 6JA", "venue-1g1ttqf", "Tommy Flynns")).toBe(
      "504, Holloway Road, London, N7 6JA",
    );
  });
});
