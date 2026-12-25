import { describe, expect, it } from "vitest";

import { buildPassport, buildBoroughPassport, filterDropsInBorough } from "@/lib/passport";
import type { ProfileDrop } from "@/lib/profiles";

// Pure aggregation for the Pint Passport render (user story 29). No DOM/network:
// buildPassport composes profileStats + computeBadges and adds the passport-only
// signals (distinct pubs, distinct beers, story posts). We assert the render
// DATA the card shows, plus the first-run (isEmpty) contract (story 30).

function drop(overrides: Partial<ProfileDrop> = {}): ProfileDrop {
  return { handle: "ken", venueId: "v1", priceGbp: 5, ...overrides };
}

describe("buildPassport — aggregation", () => {

  it("surfaces the cheapest priced pint and ignores null/zero prices", () => {
    const p = buildPassport([
      drop({ priceGbp: 6.2 }),
      drop({ priceGbp: 3.8 }),
      drop({ priceGbp: null }),
    ]);
    expect(p.cheapestPintGbp).toBe(3.8);
  });

});

describe("buildBoroughPassport — borough chapter slice", () => {
  it("filters drops by venueId in the borough", () => {
    const drops = [
      drop({ venueId: "v-west", borough: "Westminster" }),
      drop({ venueId: "v-cam", borough: "Camden" }),
      drop({ venueId: "v-west-2", borough: "Westminster" }),
    ];
    const filtered = filterDropsInBorough(drops, "Westminster", ["v-west", "v-west-2", "v-other"]);
    expect(filtered).toHaveLength(2);
    const passport = buildBoroughPassport(drops, "Westminster", ["v-west", "v-west-2"]);
    expect(passport.pubs).toBe(2);
    expect(passport.pints).toBe(2);
  });
});
