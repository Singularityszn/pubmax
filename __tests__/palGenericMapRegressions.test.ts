import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ConciergeVenue } from "@/lib/concierge/rank";

// A keyed venue resolver can map any leftover words to a listed pub. Production
// mapped the words of "OK. Show me the map" to Me'An O'Brien's this way, so the
// map tool must not resolve a pub from a request that names none.
const resolver = vi.hoisted(() => ({ match: vi.fn() }));
vi.mock("@/lib/ask/venueResolution.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ask/venueResolution.server")>();
  return { ...actual, matchVenueByName: resolver.match };
});

const MEAN: ConciergeVenue = {
  id: "venue-mean", name: "Me'An O'Brien's", area: "Soho", lat: 51.51, lng: -0.13,
  cheapestPrice: 5, priceSource: "Pub menu", priceObservedAt: "2026-01-01",
  amenities: {},
} as ConciergeVenue;

vi.mock("@/lib/concierge/venues.server", () => ({
  loadConciergeVenues: vi.fn(async () => [MEAN]),
}));

import { routeAskDeterministically } from "@/lib/ask/routingPolicy";
import { runAskTool } from "@/lib/ask/tools";

const ctx = (query: string) => ({ cityId: "london" as const, query, skipModel: true, now: Date.UTC(2026, 10, 6, 19) });

beforeEach(() => {
  resolver.match.mockReset();
  resolver.match.mockResolvedValue(MEAN);
});

describe("a generic map command names no pub", () => {
  it.each(["OK. Show me the map", "Alright, show me the map", "Hi. Show me the map", "Show me the map"])(
    "routes %s without a pub name and answers without a pub", async (query) => {
      const calls = routeAskDeterministically(query);
      expect(calls).toEqual([{ name: "propose_map_action", args: { query } }]);
      const result = await runAskTool("propose_map_action", calls[0]!.args, ctx(query));
      expect(result.cards).toEqual([]);
      expect(result.proposals).toEqual([]);
      expect(result.answerHint).not.toContain("Me'An");
      expect(resolver.match).not.toHaveBeenCalled();
    },
  );

  it("ignores a pub name a model attached to a generic map command", async () => {
    const result = await runAskTool("propose_map_action", { venueName: "OK. me map" }, ctx("OK. Show me the map"));
    expect(result.proposals).toEqual([]);
    expect(resolver.match).not.toHaveBeenCalled();
  });

  it("still opens a pub the person names", async () => {
    const result = await runAskTool("propose_map_action", { venueName: "Me'An O'Brien's" }, ctx("Show Me'An O'Brien's on the map"));
    expect(result.proposals.map((proposal) => proposal.kind)).toEqual(["open_venue", "fly_to"]);
  });
});
