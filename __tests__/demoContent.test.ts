import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { ambientPresenceCurve, ambientPresenceRows } from "@/lib/ambientPresence";
import { demoContentEnabled } from "@/lib/demoContent";
import {
  parseDrinkPriceUpdates,
} from "@/lib/drinkPriceUpdates";
import { demoDropsFor, demoPintDropsForCity } from "@/lib/pintDropSeeds";
import type { VenuePrice } from "@/lib/venues";
import { venueMenuForInspector } from "@/lib/venueMenu";

const FLAG = "NEXT_PUBLIC_DEMO_CONTENT";
const original = process.env[FLAG];
const SEEDED_VENUE_ID = "venue-16pnwmm";
const SHIPPED_MENU_UPDATES = parseDrinkPriceUpdates(
  JSON.parse(
    readFileSync(
      join(process.cwd(), "public/data/drink_price_updates/latest.json"),
      "utf8",
    ),
  ) as unknown,
  Date.parse("2026-08-05T12:00:00.000Z"),
);

function prospectPrice(): VenuePrice {
  return {
    app_price_id: "prospect-pint",
    pub_name: "Prospect of Whitby",
    pint_name: "Amstel",
    price_gbp: 6.1,
    price_text: "£6.10",
    address: "57 Wapping Wall, E1W 3SH",
    latitude: 51.5071,
    longitude: -0.0511255,
    boroughs_visible: "",
    boroughs_raw_embedded_non_anomaly: "",
    boroughs_raw_embedded_site_anomaly: "",
    primary_borough: "",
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
  };
}

afterEach(() => {
  if (original === undefined) delete process.env[FLAG];
  else process.env[FLAG] = original;
});

describe("demo content opt-in", () => {
  it("defaults OFF: a deployment that sets nothing shows no seeded activity", () => {
    delete process.env[FLAG];
    expect(demoContentEnabled()).toBe(false);
    expect(demoPintDropsForCity("london")).toEqual([]);
    expect(demoDropsFor("venue-16pnwmm")).toEqual([]);
    // 22:00 London on a Friday sits inside the busiest HOUR_BAND.
    expect(ambientPresenceCurve("venue-16pnwmm", new Date("2026-07-17T21:00:00Z"))).toBe(0);
    // The keyless presence read adds exactly these rows, so it adds none.
    expect(ambientPresenceRows(new Date("2026-07-17T21:00:00Z"))).toEqual([]);
  });

  it("never shows demo rows from the shipped drink-price artifact", () => {
    process.env[FLAG] = "on";

    const menu = venueMenuForInspector(
      { id: SEEDED_VENUE_ID, prices: [prospectPrice()] },
      SHIPPED_MENU_UPDATES,
    );

    expect(menu.some((drink) => drink.name === "Lucky Saint 0.5%")).toBe(false);
    expect(menu.some((drink) => drink.provenance.source.includes("demo"))).toBe(false);
  });

  it("only the literal 'on' enables: anything else stays off", () => {
    for (const value of ["true", "1", "ON", "yes", "off", ""]) {
      process.env[FLAG] = value;
      expect(demoContentEnabled()).toBe(false);
    }
  });
});
