import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { MapSplitListInput } from "@/lib/mapSplitList";
import type { Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

import { check } from "./support";

// CLASS: list order. A cheapest list puts every row that prints a figure before
// a row that prints none, in rising price, and a place a reader names comes
// before a pub that shares the name.

const RECENT_READ = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
const CENTRE: [number, number] = [-0.12, 51.5];
const zoneIndex = {
  rows: [{ zone: 1, medianGbp: 4.5, pricedCount: 50, enough: true }],
  ranked: [],
  dearest: null,
  cheapest: null,
  taxGbp: null,
  computedAt: "2026-11-10T00:00:00Z",
} as unknown as ZonePintIndex;

const shape = fc.oneof(
  fc.record({ kind: fc.constant("recorded" as const), pence: fc.integer({ min: 300, max: 900 }) }),
  fc.record({ kind: fc.constant("estimated" as const), pence: fc.constant(0) }),
  fc.record({ kind: fc.constant("none" as const), pence: fc.constant(0) }),
);
const place = fc.record({
  shape,
  north: fc.integer({ min: -40, max: 40 }),
  east: fc.integer({ min: -40, max: 40 }),
});
const pubs = fc.array(place, { minLength: 2, maxLength: 8 }).map((rows) => rows.map((row, index): Venue => ({
  id: `venue-${index}`,
  name: `Pub ${index}`,
  latitude: CENTRE[1] + row.north / 200,
  longitude: CENTRE[0] + row.east / 200,
  cheapestPrice: row.shape.kind === "recorded" ? row.shape.pence / 100 : null,
  priceSource: "Pub menu",
  priceObservedAt: RECENT_READ,
  ...(row.shape.kind === "estimated" ? { zone: 1, publicPricePresence: "absent", hasRecordedPrice: false } : {}),
}) as Venue));

function expectFiguresFirst(printsFigure: readonly boolean[]) {
  const firstWithout = printsFigure.indexOf(false);
  if (firstWithout === -1) return;
  expect(printsFigure.slice(firstWithout), `figure after a row with none: ${JSON.stringify(printsFigure)}`).not.toContain(true);
}

describe("history: list order", () => {
  it("the phone cheapest list puts every figure before a row with none", async () => {
    const { buildMapVenueListModel } = await import("@/lib/mapVenueList");
    await check(fc.property(pubs, (venues) => {
      const model = buildMapVenueListModel(venues, CENTRE, undefined, null, "this view", "ready", "cheapest", null, zoneIndex);
      expect(model.rows.length).toBe(venues.length);
      expectFiguresFirst(model.rows.map((row) => row.priceLabel.includes("£")));
    }));
  });

  it("the desktop cheapest list puts every figure before a row with none", async () => {
    const { buildMapSplitListGroups } = await import("@/lib/mapSplitList");
    await check(fc.property(pubs, (venues) => {
      const signals = new Map();
      const groups = buildMapSplitListGroups({
        venues,
        basePubs: [],
        restaurants: [],
        venueSignals: signals,
        dropSignals: signals,
        zoneIndex,
        viewportCenter: CENTRE,
        reader: null,
        sort: "cheapest",
      } as MapSplitListInput);
      expect(groups.venues.length).toBe(venues.length);
      expectFiguresFirst(groups.venues.map((row) => Boolean(row.price?.figure)));
      const ranked = groups.venues.flatMap((row) => row.price?.rankGbp == null ? [] : [row.price.rankGbp]);
      expect(ranked).toEqual([...ranked].sort((left, right) => left - right));
    }));
  });

  it("a place a reader names comes before a pub that shares the name", async () => {
    const { mapSearchVenuesLeadAreas } = await import("@/lib/mapSearchSuggest");
    const area = fc.constantFrom("Camden", "Victoria", "Clapham", "Angel", "Bank");
    await check(fc.property(
      area,
      fc.constantFrom((name: string) => name, (name: string) => `The ${name}`, (name: string) => `${name} Arms`),
      fc.integer({ min: 1, max: 9 }),
      (query, pubName, pubCount) => {
        expect(mapSearchVenuesLeadAreas({ query, pubCount, exactArea: true, topVenueName: pubName(query) })).toBe(false);
      },
    ));
  });
});
