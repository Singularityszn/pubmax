import { describe, it, expect } from "vitest";

import {
  nearSavingLine,
  nearestListedPub,
  rankBoroughCheapest,
  rankCityCheapest,
  rankNearMe,
  type PricedPoint,
} from "@/lib/nearMeAnswer";
import { noCrawlNearCopy } from "@/lib/nearby";
import type { VenueKind } from "@/lib/venues";

// A user standing at a central London point.
const here = { lat: 51.5074, lng: -0.1278 };

// ~0.1 km east ≈ one street over. Longitude degrees are ~69 km at London's
// latitude, so 0.001° ≈ 0.07 km — handy for placing fixtures at known-ish
// distances without hand-computing haversine.
function at(
  id: string,
  dLat: number,
  dLng: number,
  price: number | null,
  borough = "Camden",
  kind?: VenueKind,
): PricedPoint {
  return {
    id,
    name: `Pub ${id}`,
    lat: here.lat + dLat,
    lng: here.lng + dLng,
    cheapestPrice: price,
    priceSource: "Pub menu",
    priceObservedAt: "2026-01-01",
    borough,
    ...(kind !== undefined ? { kind } : {}),
  };
}

describe("Near Me branch identity", () => {
  const branches: PricedPoint[] = [
    { ...at("venue-nyowgc", 0, 0, 6.15, "Westminster"), name: "Coach & Horses", address: "1 Great Malborough Street, W1F 7HG" },
    { ...at("venue-phqazo", 0.002, 0, 5.7, "Westminster"), name: "The Coach & Horses", address: "29 Greek St, London W1D 5DH" },
  ];

  it.each([
    ["walkable", (points: PricedPoint[]) => rankNearMe(here.lat, here.lng, points, { minAnswers: 1 }).cards],
    ["widened", (points: PricedPoint[]) => rankNearMe(here.lat, here.lng, points).cards],
    ["borough", (points: PricedPoint[]) => rankBoroughCheapest(points, "Westminster")],
    ["city", (points: PricedPoint[]) => rankCityCheapest(points)],
  ] as const)("distinguishes the two pubs in the %s answer without changing their prices", (_, rank) => {
    expect(rank(branches).map((card) => [card.id, card.name, card.cheapestPrice])).toEqual([
      ["venue-phqazo", "The Coach & Horses (29 Greek St)", 5.7],
      ["venue-nyowgc", "Coach & Horses (1 Great Malborough Street)", 6.15],
    ]);
  });
});

it("does not rank or subtract a cheaper pound figure against a nearby euro pint", () => {
  const nearest = at("venue-ie-n1", 0, 0, 6);
  const next = at("venue-ie-n2", 0.001, 0, 4);
  const across = at("venue-uk-n3", 0.002, 0, 2);
  const third = at("venue-ie-n4", 0.003, 0, 7);
  const answer = rankNearMe(here.lat, here.lng, [across, next, third, nearest]);
  expect(answer.cards.map((card) => card.id)).toEqual([next.id, nearest.id, third.id]);
  expect(nearSavingLine(answer.cards, answer.nearest)).toContain("€2.00");
});

describe("nearestListedPub", () => {
  it("keeps a nearer unpriced pub eligible without inventing a pint price", () => {
    const venues = [at("cheap", 0.004, 0, 3.2), at("unpriced", 0.0001, 0, null)];

    expect(nearestListedPub(here.lat, here.lng, venues)).toMatchObject({
      id: "unpriced", walkMinutes: 1,
    });
    expect(rankNearMe(here.lat, here.lng, venues).cards.map((card) => card.id)).toEqual(["cheap"]);
    expect(venues[1]?.cheapestPrice).toBeNull();
  });

  it("reports a kilometre distance and a rounded walking estimate", () => {
    // One hundredth of a degree of latitude is about 1.112 km.
    const venue = { ...at("one-kilometre", 0, 0, null), lat: 0.01, lng: 0 };
    const answer = nearestListedPub(0, 0, [venue]);
    expect(answer?.distanceKm).toBeCloseTo(1.112, 2);
    expect(answer?.walkMinutes).toBe(14);
  });
});

describe("rankNearMe — walkable answer", () => {
  const venues: PricedPoint[] = [
    at("cheap-far", 0.006, 0.006, 4.5), // priced, near edge of walk ring, cheapest
    at("dear-close", 0.0005, 0.0005, 7.2), // nearest but dearest
    at("mid", 0.002, 0.002, 5.5),
    at("no-price", 0.0006, 0.0006, null), // disqualified: no observation
    at("far-away", 0.2, 0.2, 3.0), // priced but ~25 km — outside walk ring
  ];

  it("returns priced pubs within the walk ring, cheapest first", () => {
    const answer = rankNearMe(here.lat, here.lng, venues);
    expect(answer.scope).toBe("walkable");
    expect(answer.cards.map((c) => c.id)).toEqual(["cheap-far", "mid", "dear-close"]);
  });

  it("does not rank an anchor or a figure without its own evidence", () => {
    const answer = rankNearMe(here.lat, here.lng, [
      { ...at("half", 0, 0, 3.4), anchorLabel: "Half pint house lager" },
      { ...at("unknown", 0, 0, 3.5), priceSource: undefined },
      at("pint", 0, 0, 5),
    ]);
    expect(answer.cards.map((card) => card.id)).toEqual(["pint"]);
  });
});

describe("rankNearMe — widening when nearby is thin", () => {
  it.each([["within an hour's walk", 0.04, true], ["farther than an hour's walk", 0.05, false]])("names a pub as near or not: %s", (_, north, named) => {
    const only = [at("only", north, 0, 5)];
    expect(rankNearMe(here.lat, here.lng, only).cards.map((card) => card.id)).toEqual(named ? ["only"] : []);
    expect(nearestListedPub(here.lat, here.lng, only)?.id).toBe(named ? "only" : undefined);
    // A crawl blames the filters only where a pub of ours is near.
    expect(noCrawlNearCopy(here.lat, here.lng, [{ id: "only", latitude: here.lat + north, longitude: here.lng }]))
      .toMatch(named ? /those filters/ : /don’t plan crawls here yet/);
  });
});

describe("nearSavingLine: what the first answer is worth against the doorstep pub", () => {
  const venues: PricedPoint[] = [
    at("cheap-far", 0.006, 0.006, 4.5),
    at("dear-close", 0.001, 0.001, 7.2), // ~0.13 km: past "right here"
    at("mid", 0.002, 0.002, 5.5),
    at("no-price", 0.0001, 0.0001, null), // closer still, but unpriced: never the comparison
  ];

  it("states the per-pint gap between two listed prices and where the doorstep pub is", () => {
    const answer = rankNearMe(here.lat, here.lng, venues);
    expect(nearSavingLine(answer.cards, answer.nearest)).toBe(
      "Pub cheap-far is £2.70 a pint less than Pub dear-close, the nearest pub with a listed price (£7.20, 0.1 km).",
    );
  });

  it("compares only prices read since the given day", () => {
    const dated = (days: Record<string, string>) => venues.map((venue) => ({ ...venue, priceObservedAt: days[venue.id] ?? "2026-12-01" }));
    const line = (days: Record<string, string>) => {
      const answer = rankNearMe(here.lat, here.lng, dated(days), { compareFrom: "2026-10-03" });
      return nearSavingLine(answer.cards, answer.nearest);
    };
    expect(line({ "dear-close": "2026-06-26" })).toContain("Pub mid, the nearest pub");
    expect(line({ "cheap-far": "2026-06-26" })).toBeNull();
  });
});
