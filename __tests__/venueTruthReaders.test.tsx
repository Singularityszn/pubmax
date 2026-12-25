// The readers, held to the contract they print.
//
// Two surfaces used to publish a claim the data does not carry: the venue
// sheet's amenity row, which drew a grey chip for a blank column and read as a
// stated No, and the /today pints card, which files every row under the area
// heading whether the pub is in that area or only near it.

import { describe, expect, it } from "vitest";

import {
  buildTodayPintsForPatch,
} from "@/app/today/todayPints";
import { CENTRAL_PATCH } from "@/lib/nightPatches";
import { groupVenuePrices, type VenuePrice } from "@/lib/venues";

function priceRow(over: Partial<VenuePrice>): VenuePrice {
  return {
    app_price_id: "row",
    pub_name: "Pub",
    pint_name: "Lager",
    price_gbp: 4.8,
    price_text: "£4.80",
    address: "1 Test Street, London",
    latitude: 51.5,
    longitude: -0.1,
    boroughs_visible: "Westminster",
    boroughs_raw_embedded_non_anomaly: "",
    boroughs_raw_embedded_site_anomaly: "",
    primary_borough: "Westminster",
    rank_visible_borough: "",
    estimated_average_price_text: "",
    pub_url: "https://example.com/pint",
    scraped_at_values: "2026-01-01",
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
    source_datasets: "test",
    source_row_count: 1,
    has_visible_borough_row: true,
    has_raw_embedded_map_row: false,
    has_individual_pub_page_row: false,
    is_clean_canonical_app_row: true,
    data_quality_notes: "",
    ...over,
  };
}

describe("buildTodayPintsForPatch stamps the relation it measured", () => {
  it("calls a pub at the patch centre inside and a pub at the rim near", () => {
    // CENTRAL_PATCH resolves to Piccadilly & Soho, centre 51.511 / -0.134,
    // radius 1.4 km. One pub on that centre, one 1.25 km north of it: inside
    // the disc, outside the core.
    const areaCentre = { lat: 51.511, lng: -0.134 };
    const venues = groupVenuePrices([
      priceRow({
        app_price_id: "centre",
        pub_name: "Centre Arms",
        latitude: areaCentre.lat,
        longitude: areaCentre.lng,
        price_gbp: 4,
      }),
      priceRow({
        app_price_id: "rim",
        pub_name: "Rim Arms",
        latitude: areaCentre.lat + 1.25 / 110.574,
        longitude: areaCentre.lng,
        price_gbp: 5,
      }),
    ]);
    const built = buildTodayPintsForPatch(CENTRAL_PATCH, venues);
    expect(built).not.toBeNull();
    const relations = new Map(built!.rows.map((row) => [row.name, row.areaRelation]));
    expect(relations.get("Centre Arms")).toBe("inside");
    expect(relations.get("Rim Arms")).toBe("nearby");
  });
});
