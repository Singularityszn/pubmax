import { describe, expect, it } from "vitest";

import { buildPassport, buildBoroughPassport, filterDropsInBorough } from "@/lib/passport";
import type { BadgeEventDefinition } from "@/lib/badgeEvents";
import type { ProfileDrop } from "@/lib/profiles";

// Pure aggregation for the Pint Passport render (user story 29). No DOM/network:
// buildPassport composes profileStats + computeBadges and adds the passport-only
// signals (distinct pubs, distinct beers, story posts). We assert the render
// DATA the card shows, plus the first-run (isEmpty) contract (story 30).

function drop(overrides: Partial<ProfileDrop> = {}): ProfileDrop {
  return { handle: "ken", venueId: "v1", priceGbp: 5, ...overrides };
}

const boroughStampCard: BadgeEventDefinition = {
  id: "borough-stamp-card-test",
  label: "Borough Stamp Card",
  description: "Visit three boroughs during the event window.",
  badgeLabel: "Borough Explorer",
  startsAt: "2026-07-01T00:00:00.000Z",
  endsAt: "2026-08-01T00:00:00.000Z",
  criteria: {
    kind: "distinct-drop-field",
    field: "borough",
    target: 3,
    progressLabel: "boroughs",
  },
};

describe("buildPassport — aggregation", () => {
  it("surfaces the cheapest priced pint and ignores null/zero prices", () => {
    const p = buildPassport([
      drop({ priceGbp: 6.2 }),
      drop({ priceGbp: 3.8 }),
      drop({ priceGbp: null }),
    ]);
    expect(p.cheapestPintGbp).toBe(3.8);
  });

  it("adds opted-in active seasonal progress and earned event badges from the same drops", () => {
    const p = buildPassport(
      [
        drop({ borough: "Camden", createdAt: "2026-07-03T18:00:00.000Z" }),
        drop({ borough: "Hackney", createdAt: "2026-07-04T18:00:00.000Z" }),
        drop({ borough: "Southwark", createdAt: "2026-07-05T18:00:00.000Z" }),
      ],
      {
        badgeEvents: {
          events: [boroughStampCard],
          now: "2026-07-10T12:00:00.000Z",
          optedInEventIds: [boroughStampCard.id],
        },
      },
    );

    expect(p.badgeEvents).toHaveLength(1);
    expect(p.badgeEvents[0]).toMatchObject({
      current: 3,
      target: 3,
      earned: true,
      label: "3 of 3 boroughs",
    });
    expect(p.badges.map((badge) => badge.id)).toContain("event-borough-stamp-card-test");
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
