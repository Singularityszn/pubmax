import { describe, expect, it } from "vitest";

import {
  buildWetherspoonsDealRows,
  nextDealWindow,
  filterGreaterLondonWetherspoons,
  WETHERSPOONS_DEALS,
  WETHERSPOONS_FOOD_DRINK_SOURCE,
} from "../scripts/whatson/dealsRefresh.mjs";
import { defined } from "@/__tests__/helpers/defined";

const CORONET = {
  slug: "the-coronet-holloway",
  name: "The Coronet",
  postcode: "N7 6QA",
  latitude: 51.5548,
  longitude: -0.1132,
};

const BROADWAY = {
  slug: "the-broadway-catford",
  name: "The Broadway",
  postcode: "SE6 4SP",
  latitude: 51.4452,
  longitude: -0.0209,
};

// A real Wetherspoons pub well outside Greater London (Abingdon-on-Thames,
// Oxfordshire) — used to prove the postcode filter actually drops non-London
// venues rather than including the whole nationwide estate under a filename
// that says "london".
const OUT_OF_LONDON = {
  slug: "the-narrows-abingdon-on-thames",
  name: "The Narrows",
  postcode: "OX14 5BB",
  latitude: 51.670176,
  longitude: -1.283443,
};

describe("filterGreaterLondonWetherspoons", () => {
  it("keeps pubs whose postcode falls inside Greater London and drops the rest", () => {
    const kept = filterGreaterLondonWetherspoons([CORONET, BROADWAY, OUT_OF_LONDON]);
    expect(kept.map((p) => p.slug).sort()).toEqual(
      ["the-broadway-catford", "the-coronet-holloway"].sort(),
    );
  });
});

describe("buildWetherspoonsDealRows", () => {
  const observedAt = "2026-07-12T00:00:00.000Z"; // a Sunday

  it("emits the B1 row contract shape with confidence:'listed', a resolved startsAt/endsAt window, and the honest caveat", () => {
    const rows = buildWetherspoonsDealRows({
      deals: [defined(WETHERSPOONS_DEALS[0])],
      venues: [CORONET],
      observedAt,
    });
    expect(rows).toHaveLength(1);
    const row = defined(rows[0]);
    expect(row).toMatchObject({
      id: "deal-jdw-jdw-small-plates-monday-the-coronet-holloway",
      placeName: "The Coronet",
      lat: 51.5548,
      lng: -0.1132,
      kind: "deal",
      startsAt: "2026-07-13T11:30:00+01:00",
      endsAt: "2026-07-13T23:00:00+01:00",
      source: WETHERSPOONS_FOOD_DRINK_SOURCE,
      observedAt,
      confidence: "listed",
    });
    expect(row.title).toContain("Small Plates Club");
    expect(row.detail).toContain("£10");
    expect(row.detail).toContain("may vary per pub");
    expect(row.detail).toContain("see venue for details");
  });

  it("lists a window that is open now, not the next opening", () => {
    // Monday 13:00 London, inside Monday's 11:30-23:00 window.
    expect(nextDealWindow("Monday", "11:30", "23:00", "2026-07-13T12:00:00.000Z")).toEqual({
      startsAt: "2026-07-13T11:30:00+01:00",
      endsAt: "2026-07-13T23:00:00+01:00",
    });
  });

  it("schedules from the refresh date without replacing the source observation date", () => {
    const rows = buildWetherspoonsDealRows({
      deals: [defined(WETHERSPOONS_DEALS[3])],
      venues: [CORONET],
      observedAt,
      asOf: "2026-11-05T05:30:00.000Z",
    });
    expect(rows[0]).toMatchObject({
      observedAt: "2026-07-12T00:00:00.000Z",
      startsAt: "2026-11-05T11:30:00+00:00",
      endsAt: "2026-11-05T23:00:00+00:00",
    });
  });

  it("keeps today's deal after opening and advances it once it expires", () => {
    const rowsAt = (asOf: string) => buildWetherspoonsDealRows({
      deals: [defined(WETHERSPOONS_DEALS[3])],
      venues: [CORONET],
      observedAt,
      asOf,
    });
    expect(rowsAt("2026-11-05T20:00:00.000Z")[0]?.startsAt).toBe("2026-11-05T11:30:00+00:00");
    expect(rowsAt("2026-11-05T23:00:00.000Z")[0]?.startsAt).toBe("2026-11-12T11:30:00+00:00");
  });
});

describe("WETHERSPOONS_DEALS", () => {
  it("every deal carries a resolvable weekly slot and non-empty terms", () => {
    for (const deal of WETHERSPOONS_DEALS) {
      const observedAt = "2026-07-12T00:00:00.000Z";
      const rows = buildWetherspoonsDealRows({ deals: [deal], venues: [CORONET], observedAt });
      expect(rows).toHaveLength(1);
      expect(deal.terms.length).toBeGreaterThan(0);
    }
    // No Friday club is currently published — see dealsRefresh.mjs governance
    // comment — so none of the hand-seeded deals should target Friday.
    expect(WETHERSPOONS_DEALS.some((d) => d.dayName === "Friday")).toBe(false);
  });
});
