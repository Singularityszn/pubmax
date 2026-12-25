import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  lastOrdersOpenVenueIds,
  parseLastOrdersHoursPack,
  type LastOrdersPub,
} from "@/lib/lastOrdersList";
import { buildLastOrdersPacks, isSourcedPint } from "@/scripts/build_last_orders_pack.mjs";

const FRIDAY_2245 = new Date("2026-10-30T22:45:00Z");
const FROM = { lat: 51.5145, lng: -0.1313 }; // Soho

function pub(venueId: string, openingHours: string, metresNorth: number): LastOrdersPub {
  return {
    venueId,
    name: venueId,
    lat: FROM.lat + metresNorth / 111_320,
    lng: FROM.lng,
    openingHours,
    hoursCheckDate: "2026-10-30",
  };
}

describe("lastOrdersOpenVenueIds", () => {
  it("uses only hours observed within the last 30 days", () => {
    const pack = parseLastOrdersHoursPack({
      version: 1,
      readOn: "2026-10-30",
      rows: [
        ["venue-old", "Old Arms", FROM.lat, FROM.lng, "24/7", "2026-09-29"],
        ["venue-current", "Current Arms", FROM.lat, FROM.lng, "24/7", "2026-10-01"],
        ["venue-undated", "Undated Arms", FROM.lat, FROM.lng, "24/7", ""],
      ],
    });
    expect([...lastOrdersOpenVenueIds(pack!.pubs, FRIDAY_2245)]).toEqual(["venue-current", "venue-undated"]);
  });

  it("keeps only pubs open 30 more minutes or all night, however far away", () => {
    const ids = lastOrdersOpenVenueIds(
      [
        pub("venue-late", "Mo-Su 12:00-01:00", 0),
        pub("venue-far-late", "Mo-Su 12:00-02:00", 40_000),
        pub("venue-soon", "Mo-Su 12:00-23:10", 0),
        pub("venue-closed", "Mo-Su 12:00-22:00", 0),
        pub("venue-unknown", "Mo-Su 12:00-23:30; Dec 25 off", 0),
        pub("venue-all-night", "24/7", 0),
      ],
      FRIDAY_2245,
    );
    expect([...ids].sort()).toEqual(["venue-all-night", "venue-far-late", "venue-late"]);
  });
});

describe("the packs", () => {
  const read = (file: string) =>
    JSON.parse(readFileSync(path.join(process.cwd(), "public", "data", "last_orders", file), "utf8"));

  it("are what the builder makes from the committed sources", () => {
    const json = (...parts: string[]) => JSON.parse(readFileSync(path.join(process.cwd(), ...parts), "utf8"));
    const slim = json("public", "data", "venues_slim.json");
    const built = buildLastOrdersPacks({
      facts: json("data", "osm", "facts", "london_pub_facts.json"),
      pubs: json("data", "osm", "uk", "uk_osm_pubs.json").pubs,
      slimRows: Array.isArray(slim) ? slim : slim.rows,
      closed: json("data", "places_verification", "closed_pubs.json"),
      venueAliases: json("public", "data", "venue_id_aliases.json").aliases,
    });
    expect(read("london_hours.json")).toEqual(built.hours);
    expect(read("london_prices.json")).toEqual(built.prices);
  });

  it("keeps hours and prices on the current owner after an address correction", () => {
    const input = {
      facts: { rows: [{ osmId: "node/26603929", openingHours: "Mo-Su 12:00-22:00" }] },
      pubs: [{
        osmId: "node/26603929", name: "The Crown", lat: 51.5310186, lng: -0.4820512,
        curatedRef: { source: "curated-london-slim", id: "venue-7dqmn6" },
      }],
      slimRows: [{ id: "venue-cnzol4", cheapestPrice: 5, priceSource: "Pint Prices", priceObservedAt: "2026-10-02" }],
      venueAliases: { "venue-7dqmn6": "venue-cnzol4" },
      closed: {},
    };
    const built = buildLastOrdersPacks(input);
    expect(built.hours.rows.map((row) => row[0])).toEqual(["venue-cnzol4"]);
    expect(built.prices.rows).toEqual({ "venue-cnzol4": [5, "2026-10-02"] });
    for (const id of ["venue-7dqmn6", "venue-cnzol4"]) {
      const closed = buildLastOrdersPacks({ ...input, now: Date.parse("2026-11-01T00:00:00Z"), closed: { verifiedAt: "2026-10-01", curatedVenueIds: [id] } });
      expect(closed.hours.rows).toEqual([]);
      expect(closed.prices.rows).toEqual({});
    }
  });

  it("drops a pub with no hours and a pub verified closed", () => {
    const built = buildLastOrdersPacks({
      facts: {
        extractedAt: "2026-10-05T22:52:59Z",
        rows: [
          { osmId: "node/1", openingHours: "Mo-Su 12:00-23:00" },
          { osmId: "node/2" },
          { osmId: "node/3", openingHours: "Mo-Su 12:00-23:00" },
          { osmId: "way/4", openingHours: "Mo-Su 12:00-01:00" },
        ],
      },
      pubs: [
        { osmId: "node/1", name: "One", lat: 51.5, lng: -0.1 },
        { osmId: "node/2", name: "Two", lat: 51.5, lng: -0.1 },
        { osmId: "node/3", name: "Three", lat: 51.5, lng: -0.1 },
        { osmId: "way/4", name: "Four", lat: 51.5, lng: -0.1, curatedRef: { source: "curated-london-slim", id: "venue-four" } },
      ],
      slimRows: [{ id: "venue-four", cheapestPrice: 5.2, priceSource: "Pint Prices", priceObservedAt: "2026-10-02" }],
      now: Date.parse("2026-11-01T00:00:00Z"),
      closed: { verifiedAt: "2026-10-01", osmRefs: ["n3"] },
    });
    expect(built.hours.rows.map((row: unknown[]) => row[0])).toEqual(["venue-four", "venue-osm-n1"]);
    expect(built.hours.readOn).toBe("2026-10-05");
    expect(built.prices.rows).toEqual({ "venue-four": [5.2, "2026-10-02"] });
  });
});

describe("which curated prices count as a pint", () => {
  const sourced = { cheapestPrice: 5.2, priceSource: "Pint Prices", priceObservedAt: "2026-10-02" };

  it("keeps a sourced pint with or without a read day and refuses a half or an unsourced figure", () => {
    expect(isSourcedPint(sourced)).toBe(true);
    // The French House: a half-pint anchor with no source and no day.
    expect(isSourcedPint({ cheapestPrice: 3.4, anchorLabel: "Half pint house lager" })).toBe(false);
    expect(isSourcedPint({ ...sourced, anchorLabel: "Half pint house lager" })).toBe(false);
    expect(isSourcedPint({ ...sourced, priceSource: undefined })).toBe(false);
    expect(isSourcedPint({ ...sourced, priceObservedAt: undefined })).toBe(true);
    expect(isSourcedPint({ ...sourced, priceObservedAt: "2026-10" })).toBe(true);
    expect(isSourcedPint({ ...sourced, cheapestPrice: 0 })).toBe(false);
  });
});
