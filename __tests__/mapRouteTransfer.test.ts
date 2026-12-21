import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { inferNightContext } from "@/lib/nightPlanning";

import {
  mapGeneratedRouteDraftValue,
  transferMapRouteToDraft,
  type MapGeneratedRouteResponse,
} from "@/lib/mapRouteTransfer";
import {
  PLAN_ROUTE_DRAFT_KEY,
  PLAN_ROUTE_DRAFT_V2_KEY,
  readPlanRouteDraftEnvelope,
} from "@/lib/planRouteDraft";
import { defined } from "@/__tests__/helpers/defined";

const NOW = Date.parse("2026-07-24T12:00:00.000Z");

function memoryStorage(options: { alwaysThrow?: boolean } = {}): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => {
      if (options.alwaysThrow) throw new Error("blocked");
      values.set(key, String(value));
    },
  };
}

function fakeProof(expiresAt: number): string {
  const payload = Buffer.from(JSON.stringify({ v: 1, expiresAt }), "utf8").toString("base64url");
  return `${payload}.not-a-trusted-signature`;
}

function generateResponse(overrides: Partial<MapGeneratedRouteResponse> = {}): MapGeneratedRouteResponse {
  return {
    groundingProof: fakeProof(NOW + 2 * 60 * 60 * 1000),
    operationKey: "operation-1",
    stops: [
      { venueId: "venue-a", venueName: "Venue A", alternatives: [{ venueId: "venue-x", venueName: "Venue X" }] },
      { venueId: "venue-b", venueName: "Venue B", alternatives: [] },
      { venueId: "venue-c", venueName: "Venue C", alternatives: [] },
    ],
    inferredContext: {
      nightArea: "clapham", daypart: "evening", partyType: "friends", groupSize: 4,
      budget: "standard", budgetLimitPence: null, zeroProof: false,
      wetherspoonsPreferred: false,
      atmosphere: [], foodNeeds: [], accessibility: [], transportConstraints: [],
    },
    routeTotals: { stopCount: 3, straightLineWalkingKm: 1.2, estimatedWalkingMinutes: 20, distanceBasis: "straight-line" },
    planningConfidence: { level: "medium", score: 0.5, routeReady: false, missingEvidence: [], warnings: ["check opening"], provenance: [] },
    ...overrides,
  };
}

describe("mapGeneratedRouteDraftValue / transferMapRouteToDraft", () => {
  it("transfers the exact Route, order, alternatives, and proof as a map-generated draft", () => {
    const storage = memoryStorage();
    expect(transferMapRouteToDraft(generateResponse(), storage, NOW)).toBe(true);

    const parsed = readPlanRouteDraftEnvelope(storage, NOW);
    expect(parsed?.origin).toBe("map-generated");
    expect(parsed?.value.outcome).toBe("unanchored");
    expect(parsed?.value.stops.map((stop) => stop.venueId)).toEqual(["venue-a", "venue-b", "venue-c"]);
    expect(defined(parsed?.value.stops[0]).alternatives).toEqual([{ venueId: "venue-x", venueName: "Venue X" }]);
    expect(parsed?.value.groundingProof).toEqual(expect.any(String));
    expect(parsed?.value.operationKey).toBe("operation-1");
    expect(parsed?.value.transportBasis).toBe("straight-line");
    expect(parsed?.value.warnings).toEqual(["check opening"]);
    expect(parsed?.value.routeTotals).toMatchObject({ stopCount: 3, distanceBasis: "straight-line" });
    expect(parsed?.value.planningConfidence).toMatchObject({ level: "medium" });
    expect(parsed?.value.nightContext).toMatchObject({ daypart: "evening", partyType: "friends" });
    expect(parsed?.value.anchorVenueId).toBeNull();
  });

  it.each([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY])("keeps stop and swap evidence in %s independently", (key) => {
    const storage = memoryStorage();
    const observedAt = new Date(NOW).toISOString();
    const source = { label: "Pub menu", url: "https://example.com/menu", observedAt };
    const pint = (pence: number) => ({
      estimatedPintPricePence: pence, priceCategory: "beer", priceServing: "pint",
      priceEvidence: { pence, source, confidenceState: "fresh" },
    });
    const wine = (pence: number) => ({ category: "wine", pence, serving: null, source: "community", reportedAt: observedAt });
    for (const category of ["wine", "beer"]) {
      const response = generateResponse({
        inferredContext: { ...inferNightContext("Clapham").context, nightArea: "clapham", drinkCategory: category },
        stops: [{
          venueId: "duke", venueName: "Duke of York", ...pint(615), selectedDrinkPriceEvidence: wine(700),
          alternatives: [
            { venueId: "hatton", venueName: "Hatton", ...pint(630), selectedDrinkPriceEvidence: wine(900) },
            { venueId: "other", venueName: "Other", ...pint(300), priceServing: "half", selectedDrinkPriceEvidence: { ...wine(400), serving: "175ml" } },
          ],
        }],
        routeTotals: null,
      });
      expect(transferMapRouteToDraft(response, storage, NOW)).toBe(true);
      storage.removeItem(key === PLAN_ROUTE_DRAFT_KEY ? PLAN_ROUTE_DRAFT_V2_KEY : PLAN_ROUTE_DRAFT_KEY);
      const draft = readPlanRouteDraftEnvelope(storage, NOW);
      expect(draft?.value.groundingProof).toBe(response.groundingProof);
      const stop = defined(draft?.value.stops[0]);
      const swap = defined(stop.alternatives[0]);
      if (category === "wine") {
        expect(stop.selectedDrinkPriceEvidence).toEqual(wine(700));
        expect(swap.selectedDrinkPriceEvidence).toEqual(wine(900));
        for (const row of [stop, swap]) expect(row.estimatedPintPricePence).toBeUndefined();
      } else {
        for (const [row, pence] of [[stop, 615], [swap, 630]] as const) {
          expect(row).toMatchObject({ estimatedPintPricePence: pence, priceKind: "listed" });
          expect(row.pintPriceEvidence).toEqual({ venueId: row.venueId, pence, serving: "pint", source });
          expect(row.selectedDrinkPriceEvidence).toBeUndefined();
        }
      }
      expect(stop.alternatives[1]).toEqual({ venueId: "other", venueName: "Other" });
    }
  });

  it("keeps the alcohol-free route and every missing check from a Soho plan", () => {
    const storage = memoryStorage();
    const missingEvidence = [
      "venue_density", "identity_conflict", "price_coverage", "amenity_coverage", "opening_hours",
      "transport_anchor", "route_feasibility", "terminal_get_home", "terminal_food", "unreviewed_source",
      "venue_accessibility", "per_venue_transport", "zero_proof_options", "food_terminal_specificity",
      "current_opening_hours", "get_in_estimates", "tonight_event_evidence", "live_weather", "selected_drink_price_index",
    ];
    // A response from before grouping can carry eleven individual checks and two notices.
    const warnings = [
      "Check walking distances.", "Check each address.", "Check facilities.", "Check opening times.",
      "Check the last service.", "Check kitchen hours.", "Ask about access.", "Ask about alcohol-free drinks.",
      "Ask about group entry.", "Check tonight’s events.", "Check the weather.",
      "Some soft drink prices are missing.", "We can't check vegan menus or allergens.",
    ];
    const response = generateResponse({
      inferredContext: inferNightContext("Alcohol-free in Soho").context,
      planningConfidence: { level: "low", score: 0, routeReady: false, missingEvidence, warnings, provenance: [] },
    });
    expect(transferMapRouteToDraft(response, storage, NOW)).toBe(true);
    const draft = readPlanRouteDraftEnvelope(storage, NOW);
    expect(draft?.value.nightContext?.zeroProof).toBe(true);
    expect(draft?.value.planningConfidence?.missingEvidence).toEqual(missingEvidence);
    expect(draft?.value.planningConfidence?.warnings).toEqual(warnings);
    expect(draft?.value.warnings).toEqual(warnings);
  });

  it("carries an anchored Route with the anchor kept at Stop 1", () => {
    const storage = memoryStorage();
    transferMapRouteToDraft(generateResponse({
      outcome: "route", anchored: true, anchorVenueId: "venue-a", anchorSource: "near",
    }), storage, NOW);
    const parsed = readPlanRouteDraftEnvelope(storage, NOW);
    expect(parsed?.value.outcome).toBe("route");
    expect(parsed?.value.anchorVenueId).toBe("venue-a");
    expect(parsed?.value.anchorSource).toBe("near");
    expect(defined(parsed?.value.stops[0]).venueId).toBe("venue-a");
  });

  it("writes nothing for a malformed or empty Route (caller falls back)", () => {
    const storage = memoryStorage();
    expect(mapGeneratedRouteDraftValue({ stops: undefined })).toBeNull();
    expect(mapGeneratedRouteDraftValue(null)).toBeNull();
    expect(mapGeneratedRouteDraftValue({ stops: [{ venueName: "no id" }] })).toBeNull();
    expect(transferMapRouteToDraft({ stops: [] }, storage, NOW)).toBe(false);
    expect(storage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBeNull();
  });

  it("recovers an ungrounded Route when the proof is missing", () => {
    const storage = memoryStorage();
    expect(transferMapRouteToDraft(generateResponse({ groundingProof: undefined }), storage, NOW)).toBe(true);
    expect(readPlanRouteDraftEnvelope(storage, NOW)?.value.groundingProof).toBeNull();
  });

  it("stays non-destructive when storage throws", () => {
    const storage = memoryStorage({ alwaysThrow: true });
    expect(() => transferMapRouteToDraft(generateResponse(), storage, NOW)).not.toThrow();
    expect(transferMapRouteToDraft(generateResponse(), storage, NOW)).toBe(false);
    expect(storage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBeNull();
  });

  it("is idempotent across a duplicate navigation", () => {
    const storage = memoryStorage();
    transferMapRouteToDraft(generateResponse(), storage, NOW);
    const first = readPlanRouteDraftEnvelope(storage, NOW);
    transferMapRouteToDraft(generateResponse(), storage, NOW);
    const second = readPlanRouteDraftEnvelope(storage, NOW);
    expect(second?.value.stops.map((stop) => stop.venueId)).toEqual(first?.value.stops.map((stop) => stop.venueId));
    expect(second?.value.operationKey).toBe(first?.value.operationKey);
  });
});
