import { describe, expect, it } from "vitest";

import type { HeritageFact } from "@/lib/heritageFacts";
import {
  buildQuietPint,
  quietPintRankingPrices,
  type QuietPintCandidate,
} from "@/lib/quietPint";

// A Tuesday 10:00 London (BST) — a genuinely quiet typical-pattern window, so
// the module renders. 09:00Z + 1h BST = 10:00 London, weekday Tuesday.
const QUIET_TUESDAY = new Date("2026-07-21T09:00:00Z");
// A Friday 21:00 London — the fri/sat evening peak, a busy window.
// A Tuesday 13:00 London — a "moderate" lunchtime window (not quiet).

const wiki = (fact: string, ref = "https://en.wikipedia.org/wiki/Example"): HeritageFact => ({
  source: "wikipedia",
  fact,
  sourceRef: ref,
});

function candidate(over: Partial<QuietPintCandidate> & { venueId: string }): QuietPintCandidate {
  return {
    name: over.name ?? over.venueId,
    slug: over.slug ?? over.venueId,
    hook: over.hook ?? `${over.venueId} hook`,
    facts: over.facts ?? [wiki(over.hook ?? `${over.venueId} hook`)],
    era: over.era ?? "1700",
    listed: over.listed ?? null,
    ...over,
  };
}

// Four heritage-cited candidates spanning every grade, enough to clear the floor.
const CANDIDATES: QuietPintCandidate[] = [
  candidate({ venueId: "venue-a", slug: "a", listed: "I", era: "1600" }),
  candidate({ venueId: "venue-b", slug: "b", listed: "II*", era: "1520" }),
  candidate({ venueId: "venue-c", slug: "c", listed: "II", era: "1700" }),
  candidate({ venueId: "venue-d", slug: "d", listed: null, era: "1900" }),
];

const PRICES = new Map<string, number>([
  ["venue-a", 4.5],
  ["venue-b", 5],
  ["venue-d", 4],
]);

describe("buildQuietPint", () => {
  it.each([
    { cheapestPint: "Half-pint lager" },
    { measure: "bottle" },
    { priceSource: undefined },
  ] as const)("retains refused display prices without preferring them: %j", (change) => {
    const venues = [
      { id: "a-refused", cheapestPrice: 3.4, priceSource: "Pub menu", priceObservedAt: "2026-01-01", ...change },
      { id: "z-pint", cheapestPrice: 5, priceSource: "Pub menu", priceObservedAt: "2026-01-01" },
    ];
    const mod = buildQuietPint({
      candidates: [...venues.map((venue) => candidate({ venueId: venue.id })), candidate({ venueId: "unpriced" })],
      priceById: new Map(venues.map((venue) => [venue.id, venue.cheapestPrice])),
      rankingPriceById: quietPintRankingPrices(venues),
      now: QUIET_TUESDAY,
    });
    expect(mod!.rows.map((row) => row.id)).toEqual(["z-pint", "a-refused", "unpriced"]);
    expect(mod!.rows[1]).toMatchObject({ priceLabel: "£3.40", priceGbp: 3.4 });
  });

  it("skips candidates whose only fact is harvest web lore", () => {
    const webOnly = candidate({
      venueId: "venue-web",
      slug: "web",
      listed: "I",
      facts: [
        {
          source: "web",
          fact: "The Red Lion in Clapham has stood on the common since the eighteenth century.",
          sourceRef: "https://history.example/red-lion-clapham",
        },
      ],
    });
    const mod = buildQuietPint({
      candidates: [webOnly, ...CANDIDATES],
      priceById: PRICES,
      now: QUIET_TUESDAY,
    });
    expect(mod!.rows.map((r) => r.id)).not.toContain("venue-web");
  });

  it("shows a verified price when present and null when absent, never fabricated", () => {
    const mod = buildQuietPint({ candidates: CANDIDATES, priceById: PRICES, now: QUIET_TUESDAY });
    const byId = new Map(mod!.rows.map((r) => [r.id, r.priceLabel]));
    expect(byId.get("venue-a")).toBe("£4.50");
    expect(byId.get("venue-c")).toBeNull();
  });
});
