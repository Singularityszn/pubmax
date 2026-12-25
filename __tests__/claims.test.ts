import { describe, it, expect } from "vitest";
import { buildVenueClaims, type ClaimDrop } from "@/lib/curation";
import { groupVenuePrices, type VenuePrice } from "@/lib/venues";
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

function makeDrop(overrides: Partial<ClaimDrop> = {}): ClaimDrop {
  return {
    handle: "@thirsty_ted",
    drink: "Lager",
    priceGbp: null,
    passedDownNote: "",
    era: "",
    provenance: "anecdote",
    ...overrides,
  };
}

describe("buildVenueClaims", () => {
  it("downgrades an unverified inferred heritage note to needs-source", () => {
    const venue = defined(groupVenuePrices([
      makeRow({ pub_name: "The Nothing", description: "A grand Victorian corner pub." }),
    ])[0]);
    const claims = buildVenueClaims(venue.curation, []);
    expect(claims).toHaveLength(1);
    expect(defined(claims[0]).kind).toBe("needs-source");
    expect(defined(claims[0]).sourceRef).toBeUndefined();
  });

  it("a priced drop is a contributor claim, a note-only drop is an anecdote", () => {
    const venue = defined(groupVenuePrices([makeRow({ pub_name: "The Nothing" })])[0]);
    const claims = buildVenueClaims(venue.curation, [
      makeDrop({ priceGbp: 4.5, drink: "Ale", provenance: "contributor" }),
      makeDrop({ passedDownNote: "Best jukebox in Camden.", provenance: "anecdote" }),
    ]);
    expect(claims.map((c) => c.kind)).toEqual(["contributor", "anecdote"]);
    expect(defined(claims[0]).content).toContain("4.50");
  });

  it("a demo seed drop becomes a Baseline claim, never Contributor/Anecdote", () => {
    const venue = defined(groupVenuePrices([makeRow({ pub_name: "The Nothing" })])[0]);
    const claims = buildVenueClaims(venue.curation, [
      makeDrop({ priceGbp: 5.8, passedDownNote: "A seeded passed-down note.", provenance: "demo" }),
    ]);
    expect(claims).toHaveLength(1);
    expect(defined(claims[0]).kind).toBe("baseline");
  });
});
