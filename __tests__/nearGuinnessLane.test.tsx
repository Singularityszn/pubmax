import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { buildDrinkBrandLanding } from "@/lib/drinkBrandLanding";
import {
  cheapestGuinnessNearby,
  type NearGuinnessPrice,
  type PricedPoint,
} from "@/lib/nearMeAnswer";
import { nearGuinnessPrices } from "@/lib/nearGuinness.server";
import { loadBeerPricedVenues } from "@/lib/listedBeerPrices.server";
import type { Venue, VenuePrice } from "@/lib/venues";

// Launch review B3: "Cheapest Guinness within about 15 minutes" on /near, built from
// the venues the near answer already ranks and the drink page's own Guinness
// row, linked to /drink/guinness, and silent when nothing is in reach.

const here = { lat: 51.5074, lng: -0.1278 };

function at(id: string, dLat: number, cheapestPrice: number | null = 4): PricedPoint {
  return {
    id,
    name: `Pub ${id}`,
    lat: here.lat + dLat,
    lng: here.lng,
    cheapestPrice,
    borough: "Westminster",
  };
}

describe("cheapestGuinnessNearby", () => {
  // 0.001 degrees of latitude is about 111 m.
  const near = at("near", 0.002);
  const edge = at("edge", 0.009);
  const far = at("far", 0.02);

  it("picks the cheapest listed Guinness within about 15 minutes", () => {
    const prices: NearGuinnessPrice[] = [
      ["near", 6.2, "2026-09-14", "Fixture publisher"],
      ["edge", 5.4, "2026-10-02", "Fixture publisher"],
      ["far", 3.9, "2026-10-02", "Fixture publisher"],
    ];
    const answer = cheapestGuinnessNearby(here.lat, here.lng, [near, edge, far], prices);
    expect(answer).toMatchObject({ id: "edge", name: "Pub edge", priceGbp: 5.4, observedOn: "2026-10-02" });
  });

  it("qualifies the Guinness row without borrowing the anchor evidence", () => {
    for (const row of [["near", 5, "2026-10-02", "Pub menu"], ["near", 5, null, "Pub menu"], ["near", 5, "2999-01-01", "Pub menu"]] as NearGuinnessPrice[]) {
      expect(cheapestGuinnessNearby(here.lat, here.lng, [near], [row])?.priceGbp).toBe(5);
    }
    expect(cheapestGuinnessNearby(here.lat, here.lng, [near], [["near", 5, "2026-10-02", null]])).toBeNull();
  });

  it("returns nothing when no Guinness is listed within about 15 minutes", () => {
    expect(cheapestGuinnessNearby(here.lat, here.lng, [far], [["far", 3.9, "2026-10-02", "Fixture publisher"]])).toBeNull();
    expect(cheapestGuinnessNearby(here.lat, here.lng, [near], [])).toBeNull();
  });
});

describe("nearGuinnessPrices (the server half)", () => {
  it("reads every Guinness price the way /drink/guinness does", async () => {
    const venues = await loadBeerPricedVenues();
    const landing = buildDrinkBrandLanding("guinness", venues);
    expect(landing).not.toBeNull();
    const tuples = nearGuinnessPrices(venues);
    expect(tuples.length).toBe(landing!.totalPricedVenues);
    const byVenue = new Map(tuples.map(([id, price]) => [id, price]));
    for (const row of landing!.rows) {
      expect(byVenue.get(row.venueId)).toBe(row.priceGbp);
    }
  });

  it("publishes only the selected Guinness row with its own serving and evidence", () => {
    const listed = (id: string, row: Partial<VenuePrice> = {}): Venue => ({
      id, name: `Pub ${id}`, primaryBorough: "Westminster", cheapestPrice: 3,
      prices: [{ app_price_id: id, pub_name: `Pub ${id}`, address: "1 Test Street", latitude: 51.5, longitude: -0.1, pint_name: "Guinness", price_gbp: 5, pub_url: "https://example.com/menu", scraped_at_values: "2026-01-01", ...row }],
    } as Venue);
    const controls = Array.from({ length: 20 }, (_, i) => listed(`control-${i}`));
    const candidates = [
      listed("own-row"),
      listed("half", { pint_name: "Half-pint Guinness" }),
      listed("bottle", { pint_name: "Guinness 330ml bottle" }),
      listed("missing-source", { pub_url: "" }),
      listed("missing-day", { scraped_at_values: "" }),
      listed("future", { scraped_at_values: "2999-01-01" }),
    ];
    const rows = nearGuinnessPrices([...controls, ...candidates]);
    expect(rows).toHaveLength(23);
    expect(rows.filter(([id]) => !id.startsWith("control-"))).toEqual([
      ["own-row", 5, "2026-01-01", "example.com"],
      ["missing-day", 5, null, "example.com"],
      ["future", 5, null, "example.com"],
    ]);
  });
});
