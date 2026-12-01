import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  isLastOrdersHour,
  LAST_ORDERS_ORDER_LINE,
  lastOrdersCountdownLabel,
  lastOrdersMapRequested,
  lastOrdersOpenVenueIds,
  parseLastOrdersHoursPack,
  parseLastOrdersPricesPack,
  rankLastOrders,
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

describe("rankLastOrders", () => {
  const pubs = [
    pub("venue-late-dear", "Mo-Su 12:00-01:00", 150),
    pub("venue-late-cheap", "Mo-Su 12:00-01:00", 200),
    pub("venue-closes-soon", "Mo-Su 12:00-23:10", 50),
    pub("venue-closed", "Mo-Su 12:00-22:00", 50),
    pub("venue-unknown", "Mo-Su 12:00-23:30; Dec 25 off", 50),
    pub("venue-far", "Mo-Su 12:00-02:00", 4_000),
    pub("venue-walk-too-long", "Mo-Su 12:00-23:20", 1_900),
    pub("venue-all-night", "24/7", 900),
  ];
  const prices = new Map([
    ["venue-late-dear", { priceGbp: 7.2, observedAt: "2026-10-02" }],
    ["venue-late-cheap", { priceGbp: 5.1, observedAt: "2026-10-02" }],
  ]);
  const rows = rankLastOrders({ pubs, prices, from: FROM, now: FRIDAY_2245 });

  it("lists only pubs whose sourced hours run at least 30 more minutes", () => {
    const ids = rows.map((row) => row.venueId);
    expect(ids).not.toContain("venue-closes-soon");
    expect(ids).not.toContain("venue-closed");
    expect(ids).not.toContain("venue-unknown");
  });

  it("leaves off a pub too far to walk to, or one that would close on arrival", () => {
    const ids = rows.map((row) => row.venueId);
    expect(ids).not.toContain("venue-far");
    // 35 minutes left, but a 23-minute walk leaves less than a quarter of an hour.
    expect(ids).not.toContain("venue-walk-too-long");
  });

  it("puts the cheaper pint first at the same walk, and carries the countdown", () => {
    expect(rows.map((row) => row.venueId)).toEqual(["venue-late-cheap", "venue-late-dear", "venue-all-night"]);
    expect(rows[0]).toMatchObject({ minutesLeft: 135, closesAt: "01:00" });
    expect(rows[0]?.walkMinutes).toBeLessThanOrEqual(3);
    expect(rows[2]).toMatchObject({ minutesLeft: null, closesAt: null, price: null });
  });
});

describe("the order the list promises", () => {
  // 80 m is a 1-minute walk, 380 m a 5-minute one, 480 m a 6-minute one.
  const pubs = [
    pub("venue-one-min-dear", "Mo-Su 12:00-01:00", 80),
    pub("venue-five-min-cheap", "Mo-Su 12:00-01:00", 380),
    pub("venue-six-min-cheapest", "Mo-Su 12:00-01:00", 480),
  ];
  const prices = new Map([
    ["venue-one-min-dear", { priceGbp: 7.5, observedAt: null }],
    ["venue-five-min-cheap", { priceGbp: 5, observedAt: null }],
    ["venue-six-min-cheapest", { priceGbp: 3.5, observedAt: null }],
  ]);

  it("puts the cheaper pint first inside a five-minute step, and a nearer step first", () => {
    const rows = rankLastOrders({ pubs, prices, from: FROM, now: FRIDAY_2245 });
    expect(rows.map((row) => [row.venueId, row.walkMinutes])).toEqual([
      ["venue-five-min-cheap", 5],
      ["venue-one-min-dear", 1],
      ["venue-six-min-cheapest", 6],
    ]);
  });

  it("says so in the words the reader sees", () => {
    expect(LAST_ORDERS_ORDER_LINE).toBe(
      "Nearest first in five-minute walking steps, and the cheapest pint first inside each step.",
    );
    const panel = readFileSync(path.join(process.cwd(), "app/tonight/TonightLastOrdersPanel.tsx"), "utf8");
    expect(panel).toContain("{LAST_ORDERS_ORDER_LINE}");
    expect(panel).not.toContain("Nearest first, then the");
  });
});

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
    expect(rankLastOrders({ pubs: pack!.pubs, prices: new Map(), from: FROM, now: FRIDAY_2245 }).map((row) => row.venueId))
      .toEqual(["venue-current", "venue-undated"]);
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

  it("reads the map address that turns it on", () => {
    expect(lastOrdersMapRequested("?lastOrders=1")).toBe(true);
    expect(lastOrdersMapRequested("?sel=venue-a&lastOrders=1")).toBe(true);
    expect(lastOrdersMapRequested("?lastOrders=0")).toBe(false);
    expect(lastOrdersMapRequested("")).toBe(false);
  });
});

describe("lastOrdersCountdownLabel", () => {
  it("reads minutes inside two hours, the close past that, and all night for 24/7", () => {
    expect(lastOrdersCountdownLabel({ minutesLeft: 41, closesAt: "23:30" })).toBe("Open 41 more min");
    expect(lastOrdersCountdownLabel({ minutesLeft: 135, closesAt: "01:00" })).toBe("Open until 01:00");
    expect(lastOrdersCountdownLabel({ minutesLeft: null, closesAt: null })).toBe("Open all night");
  });
});

describe("isLastOrdersHour", () => {
  it("is the London late window, 21:30 to 03:59", () => {
    expect(isLastOrdersHour(new Date("2026-10-30T21:29:00Z"))).toBe(false);
    expect(isLastOrdersHour(new Date("2026-10-30T21:30:00Z"))).toBe(true);
    expect(isLastOrdersHour(FRIDAY_2245)).toBe(true);
    expect(isLastOrdersHour(new Date("2026-10-31T03:59:00Z"))).toBe(true);
    expect(isLastOrdersHour(new Date("2026-10-31T04:00:00Z"))).toBe(false);
    // BST: 20:30 UTC on 31 August is 21:30 in London.
    expect(isLastOrdersHour(new Date("2026-08-31T20:30:00Z"))).toBe(true);
  });
});

describe("the packs", () => {
  const read = (file: string) =>
    JSON.parse(readFileSync(path.join(process.cwd(), "public", "data", "last_orders", file), "utf8"));

  it("parse, and drop a malformed row rather than guess at it", () => {
    const parsed = parseLastOrdersHoursPack({
      version: 1,
      readOn: "2026-10-05",
      rows: [
        ["venue-a", "A", 51.5, -0.1, "Mo-Su 12:00-23:00", "2025-04"],
        ["venue-b", "B", "51.5", -0.1, "Mo-Su 12:00-23:00", ""],
        ["venue-c", "C", 51.5, -0.1, "", ""],
      ],
    });
    expect(parsed?.pubs.map((row) => row.venueId)).toEqual(["venue-a"]);
    expect(parsed?.pubs[0]?.hoursCheckDate).toBe("2025-04");
    expect(parseLastOrdersHoursPack({ version: 2, rows: [] })).toBeNull();
    expect(
      parseLastOrdersPricesPack({
        version: 1,
        rows: { "venue-a": [5.5, "2026-10-02"], "venue-b": [0, ""], "venue-undated": [4.2, ""] },
      }),
    ).toEqual(new Map([["venue-a", { priceGbp: 5.5, observedAt: "2026-10-02" }]]));
  });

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

  it("keeps the OSM pack OSM's alone and credits it", () => {
    const hours = read("london_hours.json");
    expect(hours).toMatchObject({ license: "ODbL 1.0", source: "OpenStreetMap" });
    const prices = read("london_prices.json");
    expect(prices.license).toBeUndefined();
    for (const row of hours.rows) expect(row).toHaveLength(6);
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

  it("expires each OSM and curated closure on its own observation day, including aliases", () => {
    const pubs = [
      { osmId: "node/1", name: "One", lat: 51.5, lng: -0.1 },
      { osmId: "node/2", name: "Two", lat: 51.5, lng: -0.1 },
      { osmId: "node/3", name: "Three", lat: 51.5, lng: -0.1, curatedRef: { source: "curated-london-slim", id: "venue-old" } },
      { osmId: "node/4", name: "Four", lat: 51.5, lng: -0.1, curatedRef: { source: "curated-london-slim", id: "venue-four" } },
    ];
    const input = {
      facts: { rows: pubs.map((pub) => ({ osmId: pub.osmId, openingHours: "24/7" })) },
      pubs,
      slimRows: ["venue-three", "venue-four"].map((id) => ({ id, cheapestPrice: 5, priceSource: "Pint Prices", priceObservedAt: "2026-10-02" })),
      venueAliases: { "venue-old": "venue-three" },
      closed: {
        verifiedAt: "2026-11-01",
        osmRefs: ["n1", "n2"],
        osmVerifiedAt: { n1: "2026-09-15", n2: "2026-10-01" },
        curatedVenueIds: ["venue-old", "venue-four"],
        curatedVerifiedAt: { "venue-old": "2026-09-15", "venue-four": "2026-10-01" },
      },
    };
    expect(buildLastOrdersPacks({ ...input, now: Date.parse("2027-09-14T23:59:59Z") }).hours.rows).toEqual([]);
    const expired = buildLastOrdersPacks({ ...input, now: Date.parse("2027-09-15T00:00:00Z") });
    expect(expired.hours.rows.map((row) => row[0])).toEqual(["venue-osm-n1", "venue-three"]);
    expect(expired.prices.rows).toEqual({ "venue-three": [5, "2026-10-02"] });
    expect(buildLastOrdersPacks({ ...input, now: Date.parse("2027-10-01T00:00:00Z") }).hours.rows).toHaveLength(4);
  });
});

describe("which curated prices count as a pint", () => {
  const sourced = { cheapestPrice: 5.2, priceSource: "Pint Prices", priceObservedAt: "2026-10-02" };

  it("keeps a sourced, dated pint and refuses a half, an unsourced or an undated figure", () => {
    expect(isSourcedPint(sourced)).toBe(true);
    // The French House: a half-pint anchor with no source and no day.
    expect(isSourcedPint({ cheapestPrice: 3.4, anchorLabel: "Half pint house lager" })).toBe(false);
    expect(isSourcedPint({ ...sourced, anchorLabel: "Half pint house lager" })).toBe(false);
    expect(isSourcedPint({ ...sourced, priceSource: undefined })).toBe(false);
    expect(isSourcedPint({ ...sourced, priceObservedAt: undefined })).toBe(false);
    expect(isSourcedPint({ ...sourced, priceObservedAt: "2026-10" })).toBe(false);
    expect(isSourcedPint({ ...sourced, cheapestPrice: 0 })).toBe(false);
  });

  it("keeps the half pint out of the price pack, and out of the committed one", () => {
    const built = buildLastOrdersPacks({
      facts: {
        extractedAt: "2026-10-05T22:52:59Z",
        rows: [
          { osmId: "way/1", openingHours: "Mo-Su 12:00-23:00" },
          { osmId: "way/2", openingHours: "Mo-Su 12:00-23:00" },
          { osmId: "way/3", openingHours: "Mo-Su 12:00-23:00" },
        ],
      },
      pubs: [1, 2, 3].map((n) => ({
        osmId: `way/${n}`,
        name: `Pub ${n}`,
        lat: 51.5,
        lng: -0.1,
        curatedRef: { source: "curated-london-slim", id: `venue-${n}` },
      })),
      slimRows: [
        { id: "venue-1", ...sourced },
        { id: "venue-2", cheapestPrice: 3.4, anchorLabel: "Half pint house lager" },
        { id: "venue-3", cheapestPrice: 4.1 },
      ],
      closed: {},
    });
    expect(built.prices.rows).toEqual({ "venue-1": [5.2, "2026-10-02"] });
    const committed = JSON.parse(
      readFileSync(path.join(process.cwd(), "public", "data", "last_orders", "london_prices.json"), "utf8"),
    );
    expect(committed.rows["venue-1kpe609"]).toBeUndefined();
    for (const [, observedAt] of Object.values(committed.rows) as [number, string][]) {
      expect(observedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
