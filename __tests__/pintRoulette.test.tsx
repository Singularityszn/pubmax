import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { slimVenueToPin } from "@/lib/slimPins";
import {
  PINT_ROULETTE_START,
  PINT_ROULETTE_WALK_MINUTES,
  nextPintRouletteSession,
  pintRoulettePointFromVenue,
  pintRouletteFactLine,
  pintRoulettePool,
  seededRouletteRandom,
  spinPintRoulette,
  type PintRouletteFact,
  type PintRoulettePoint,
} from "@/lib/pintRoulette";
import { pintRouletteFacts } from "@/lib/pintRouletteFacts.server";

// Pint roulette (launch review D2): one random pub with a listed pint within a
// 15 minute walk, under the reader's fair pint, and one dry line from stored
// facts only.

const here = { lat: 51.5074, lng: -0.1278 };

function pub(id: string, dLat: number, overrides: Partial<PintRoulettePoint> = {}): PintRoulettePoint {
  return {
    id,
    name: `The ${id}`,
    lat: here.lat + dLat,
    lng: here.lng,
    borough: "Westminster",
    cheapestPrice: 5,
    priceSource: "Pint Prices",
    priceObservedAt: "2026-10-02",
    ...overrides,
  };
}

// 0.001 degrees of latitude is about 111 m.
const near = pub("near", 0.002);
const edge = pub("edge", 0.009);
const far = pub("far", 0.02);

describe("the wheel holds only priced pubs", () => {
  it("drops a pub with no price or no publisher and keeps one with no read day", () => {
    const pool = pintRoulettePool(here.lat, here.lng, [
      near,
      pub("unpriced", 0.001, { cheapestPrice: null }),
      pub("no-source", 0.001, { priceSource: undefined }),
      pub("no-day", 0.001, { priceObservedAt: undefined }),
      pub("bad-day", 0.001, { priceObservedAt: "soon" }),
      pub("zero", 0.001, { cheapestPrice: 0 }),
    ]);
    expect(pool.map((candidate) => candidate.point.id).sort()).toEqual(["bad-day", "near", "no-day"]);
  });
});

describe("the walk is a limit", () => {
  it("never spins a pub past the walk, whatever the seed", () => {
    for (let seed = 0; seed < 50; seed += 1) {
      const pick = spinPintRoulette(here.lat, here.lng, [near, edge, far], [], { random: seededRouletteRandom(seed) });
      expect(pick?.id).not.toBe("far");
      expect(pick!.walkMinutes).toBeLessThanOrEqual(PINT_ROULETTE_WALK_MINUTES);
    }
  });

  it("says nothing rather than widening when nothing is in the walk", () => {
    expect(spinPintRoulette(here.lat, here.lng, [far], [], { random: () => 0.5 })).toBeNull();
  });
});

describe("the price cap", () => {
  const cheap = pub("cheap", 0.001, { cheapestPrice: 4.6 });
  const dear = pub("dear", 0.002, { cheapestPrice: 6.9 });

  it("keeps only pubs at or under the reader's fair pint", () => {
    expect(pintRoulettePool(here.lat, here.lng, [cheap, dear], { priceCapGbp: 5 }).map((c) => c.point.id)).toEqual(["cheap"]);
    expect(pintRoulettePool(here.lat, here.lng, [cheap, dear], { priceCapGbp: 4.6 }).map((c) => c.point.id)).toEqual(["cheap"]);
  });
});

describe("the dry line is only what is stored", () => {
  it("prints no line at all when nothing is stored", () => {
    expect(pintRouletteFactLine(undefined, false)).toBeNull();
    expect(pintRouletteFactLine(["x", null, null], false)).toBeNull();
  });

  it("refuses a grade or a date it cannot vouch for", () => {
    expect(pintRouletteFactLine(["x", "III", null], false)).toBeNull();
    expect(pintRouletteFactLine(["x", null, "Linked to 1701"], false)).toBeNull();
    expect(pintRouletteFactLine(["x", null, "A lovely old boozer"], false)).toBeNull();
  });

  it("reads the picked pub's own facts, never a neighbour's", () => {
    const facts: PintRouletteFact[] = [["other", "I", "Founded 1520"]];
    const pick = spinPintRoulette(here.lat, here.lng, [near], facts, { random: () => 0 });
    expect(pick?.factLine).toBeNull();
    const garden = spinPintRoulette(
      here.lat,
      here.lng,
      [pub("g", 0.001, { filterHints: { amenities: { beerGarden: true } } })],
      [["g", "II", null]],
      { random: () => 0 },
    );
    expect(garden?.factLine).toBe("Grade II listed, beer garden.");
  });
});

describe("the server facts (stored data only)", () => {
  it("joins grades and dates onto priced pubs only", async () => {
    const facts = await pintRouletteFacts(
      [
        { id: "priced", cheapestPrice: 5 },
        { id: "unpriced", cheapestPrice: null },
        { id: "plain", cheapestPrice: 4 },
      ],
      [
        { venueId: "priced", era: "1846", dateLabel: "Built 1846", sourced: true } as never,
        { venueId: "unpriced", era: "1520", dateLabel: "Founded 1520", sourced: true } as never,
      ],
      async (id) => (id === "priced" || id === "unpriced" ? "II" : null),
    );
    expect(facts).toEqual([["priced", "II", "Built 1846"]]);
  });
});

describe("the map's wheel", () => {
  const mapPin = (id: string, price: number | null, extra: Record<string, unknown> = {}) =>
    pintRoulettePointFromVenue(slimVenueToPin({
      id, name: `The ${id}`, lat: here.lat + 0.002, lng: here.lng, borough: "Westminster", locality: "Soho",
      cheapestPrice: price, priceSource: "Pint Prices", priceObservedAt: "2026-10-02", ...extra,
    }));

  it("spins a pin's listed pint and never a pin that only carries a modelled estimate", () => {
    const estimated = mapPin("estimated", null, {
      estimate: { priceGbp: 4.1, basis: "regional_baseline:westminster", sampleSize: 40, computedAt: "2026-10-02T12:00:00.000Z" },
    });
    const pool = pintRoulettePool(here.lat, here.lng, [mapPin("listed", 5.4), estimated, mapPin("unpriced", null)]);
    expect(pool.map((candidate) => [candidate.point.id, candidate.point.borough, candidate.priceGbp])).toEqual([["listed", "Soho", 5.4]]);
  });

  it("gives three spins, an empty wheel costs none, and the last pick stays once they are spent", () => {
    const pick = spinPintRoulette(here.lat, here.lng, [near, edge], [], { random: seededRouletteRandom(1) });
    let session = nextPintRouletteSession(PINT_ROULETTE_START, { type: "spin", pick: null });
    expect(session).toEqual({ phase: "empty", spinsLeft: 3 });
    for (let spin = 0; spin < 4; spin += 1) {
      session = nextPintRouletteSession(session, { type: "spin", pick });
      session = nextPintRouletteSession(session, { type: "land" });
    }
    expect(session).toMatchObject({ phase: "landed", spinsLeft: 0, turn: 3, pick });
  });
});
