import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NightSignalClaim } from "@/lib/nightSignalClaims";

vi.mock("server-only", () => ({}));

const { isLimitedMock, loadConciergeVenuesMock, resolvePlanningAnchorMock, categoryIndexMock, signalSnapshot } = vi.hoisted(() => ({
  isLimitedMock: vi.fn(async () => false),
  loadConciergeVenuesMock: vi.fn(),
  resolvePlanningAnchorMock: vi.fn(),
  categoryIndexMock: vi.fn(),
  signalSnapshot: { version: 1, generatedAt: "2026-01-01T00:00:00.000Z", claims: [] as NightSignalClaim[] },
}));

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/public/data/weather/latest.json", () => ({
  default: { version: 1, generatedAt: "2026-01-01T00:00:00.000Z", observations: [] },
}));
vi.mock("@/public/data/night_signals/latest.json", () => ({ default: signalSnapshot }));
vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: isLimitedMock };
});
vi.mock("@/lib/concierge/venues.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/concierge/venues.server")>();
  loadConciergeVenuesMock.mockImplementation(actual.loadConciergeVenues);
  return { ...actual, loadConciergeVenues: loadConciergeVenuesMock };
});
vi.mock("@/lib/walkRouteProvider", () => ({
  fetchWalkLegRoute: vi.fn(async () => null),
  orsApiKey: vi.fn(() => null),
}));
vi.mock("@/lib/walkRouteStore", () => ({
  walkRouteStore: () => ({ getLeg: vi.fn(async () => null), putLeg: vi.fn(async () => undefined) }),
}));
vi.mock("@/lib/communityPriceStore", () => ({
  readCommunityPriceCategoryIndex: categoryIndexMock,
}));
vi.mock("@/lib/planningAnchor.server", () => ({ resolvePlanningAnchor: resolvePlanningAnchorMock }));

import { POST } from "@/app/api/plans/generate/route";
import { verifyAnchoredPlanGroundingProofV2 } from "@/lib/planGrounding.server";
import type { ConciergeVenue } from "@/lib/concierge/rank";
import type { PlanIntakeHandoff } from "@/lib/planIntake";
import { proposalPreservesNight } from "@/lib/slidingDoors";
import type { PlanState } from "@/lib/plan";

function claphamVenue(id: string, index: number, options: Partial<ConciergeVenue> = {}): ConciergeVenue {
  return {
    id,
    name: `Venue ${id}`,
    area: "Lambeth",
    lat: 51.462 + index * 0.001,
    lng: -0.138 + index * 0.001,
    cheapestPrice: 5,
    amenities: { beerGarden: false, cocktails: false, food: false, liveSports: false, liveMusic: false },
    nearWater: false,
    hasStory: false,
    canonical: true,
    ...options,
  };
}

function intake(overrides: Partial<PlanIntakeHandoff> = {}): PlanIntakeHandoff {
  return {
    version: 1,
    area: { kind: "night-patch", id: "clapham" },
    timeWindow: null,
    groupSize: 4,
    budget: { tier: "standard", limitPence: null },
    accessibilityNeeds: [],
    skipped: ["time-window"],
    ...overrides,
  };
}

function resolved(venueId: string) {
  return {
    status: "resolved" as const,
    display: {
      venueId, venueName: "Anchor", areaName: "Clapham", startLabel: null,
      priceEvidence: null, routeWindowOk: true, budgetCompatible: true, accessibilityCompatible: true,
    },
    canonical: {
      cityId: "london" as const, venueId, nightAreaSlug: "clapham-high-street", acceptedArea: { kind: "night-patch" as const, id: "clapham" as const },
      coordinates: { lat: 51.462, lng: -0.138 }, startsAt: null, priceObservedAt: null, priceFreshnessKind: "unknown" as const,
    },
  };
}

function generate(body: Record<string, unknown>): Promise<Response> {
  return POST(new Request("http://localhost/api/plans/generate", {
    method: "POST",
    body: JSON.stringify(body),
  }));
}

function reviewedAvoidSignal(venueId: string): void {
  const now = Date.now();
  const observedAt = new Date(now - 60_000).toISOString();
  signalSnapshot.generatedAt = observedAt;
  signalSnapshot.claims = [{
    id: "pub-safety", kind: "access", entity: { type: "venue", id: venueId },
    claim: "A reviewed safety issue excludes this pub.",
    sourceUrl: "https://pub.example/safety", publisher: "Pub operations", publishedAt: observedAt,
    observedAt, expiresAt: new Date(now + 86_400_000).toISOString(), confidence: 1,
    reviewState: "approved", verification: "manual_review", routeEffect: "avoid",
    corroboratingSources: [], reviewedAt: observedAt, reviewAuthority: "operations",
  }];
}

const ANCHOR = { venueId: "anchor-venue", source: "near", acceptedArea: { kind: "night-patch", id: "clapham" }, startsAt: null };

describe("POST /api/plans/generate — anchored", () => {
  beforeEach(() => {
    isLimitedMock.mockClear();
    isLimitedMock.mockResolvedValue(false);
    loadConciergeVenuesMock.mockClear();
    resolvePlanningAnchorMock.mockReset();
    categoryIndexMock.mockReset();
    categoryIndexMock.mockResolvedValue({ prices: [], degraded: false, truncated: false });
    signalSnapshot.claims = [];
    process.env.PLAN_IDEMPOTENCY_SECRET = "a".repeat(48);
  });
  afterEach(() => {
    delete process.env.PLAN_IDEMPOTENCY_SECRET;
  });

  it.each([1, 3])("preserves a historical anchor and its exact proof with %i available pubs", async (count) => {
    resolvePlanningAnchorMock.mockResolvedValue(resolved("venue-7qifhm"));
    loadConciergeVenuesMock.mockResolvedValueOnce([
      claphamVenue("venue-7qifhm", 0),
      ...Array.from({ length: count - 1 }, (_, index) => claphamVenue(`companion-${index}`, index + 1)),
    ]);
    const response = await generate({ intake: intake(), anchor: {
      ...ANCHOR, venueId: "venue-aihlwx",
      ...(count === 3 ? { venueIds: ["venue-aihlwx", "companion-0", "companion-1"] } : {}),
    } });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.outcome).toBe(count === 1 ? "anchor-only" : "route");
    expect(body.stops).toHaveLength(count);
    expect(body.stops[0].venueId).toBe("venue-aihlwx");
    expect(body.anchorVenueId).toBe("venue-aihlwx");
    const ids = body.stops.map((stop: { venueId: string }) => stop.venueId);
    expect(verifyAnchoredPlanGroundingProofV2(body.groundingProof, ids, body.operationKey))
      .toMatchObject({ ok: true, anchorVenueId: "venue-aihlwx" });
    expect(verifyAnchoredPlanGroundingProofV2(body.groundingProof, ["venue-7qifhm", ...ids.slice(1)], body.operationKey).ok).toBe(false);
    const historical: PlanState = {
      plan: { id: "historical", title: "Night", startTime: "2026-11-16T18:00:00.000Z", createdAt: "2026-11-15T18:00:00.000Z", anchorVenueId: "venue-aihlwx" },
      stops: [{ venueId: "venue-aihlwx", venueName: "Horniman", position: 0 }],
      actions: [{ id: "arrived", type: "arrived", stopPosition: 0, venueId: "venue-aihlwx", ending: null, createdAt: "2026-11-16T19:00:00.000Z" }],
      crew: [],
    };
    expect(proposalPreservesNight(historical, body.stops)).toBe(true);
    expect(historical.stops[0]?.venueId).toBe("venue-aihlwx");
  });

  it("keeps generic generation unanchored when no accepted Venue is supplied", async () => {
    const response = await generate({ query: "Four of us after work in Clapham, cheap and lively" });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.grounded).toBe(true);
    expect(body.stops).toHaveLength(3);
    expect(body.outcome).toBeUndefined();
    expect(body.anchored).toBeUndefined();
    expect(resolvePlanningAnchorMock).not.toHaveBeenCalled();
  });

  it.each([
    [["anchor-venue", "listed-1", "listed-2"]],
    [["anchor-venue", "listed-1"]],
  ])("routes only the imported cluster %j and signs its exact ordered stops", async (venueIds) => {
    resolvePlanningAnchorMock.mockResolvedValue(resolved("anchor-venue"));
    loadConciergeVenuesMock.mockResolvedValueOnce([
      claphamVenue("anchor-venue", 0), claphamVenue("listed-1", 1), claphamVenue("listed-2", 2),
      claphamVenue("outside-list", 1, { cheapestPrice: 1 }),
    ]);
    const response = await generate({ intake: intake(), context: { stopCount: venueIds.length },
      anchor: { ...ANCHOR, venueIds } });
    const body = await response.json();
    expect(response.status).toBe(200);
    const ids = body.stops.map((stop: { venueId: string }) => stop.venueId);
    expect(new Set(ids)).toEqual(new Set(venueIds));
    expect(ids[0]).toBe("anchor-venue");
    expect(verifyAnchoredPlanGroundingProofV2(body.groundingProof, ids, body.operationKey).ok).toBe(true);
    expect(verifyAnchoredPlanGroundingProofV2(body.groundingProof, [...ids].reverse(), body.operationKey).ok).toBe(false);
  });

  it("refuses a kept list instead of answering with the first pub alone", async () => {
    resolvePlanningAnchorMock.mockResolvedValue(resolved("anchor-venue"));
    loadConciergeVenuesMock.mockResolvedValueOnce([claphamVenue("anchor-venue", 0), claphamVenue("listed-1", 18), claphamVenue("x", 1)]);
    const response = await generate({ intake: intake(), context: { stopCount: 2 },
      anchor: { ...ANCHOR, venueIds: ["anchor-venue", "listed-1"] } });
    const body = await response.json();
    expect(body).toMatchObject({ outcome: "anchor-conflict", reason: "ANCHOR_ROUTE_CONFLICT", stops: [] });
    expect(body.groundingProof).toBeUndefined();
  });

  it("refuses a replacement when an imported pub is unavailable", async () => {
    resolvePlanningAnchorMock.mockResolvedValue(resolved("anchor-venue"));
    loadConciergeVenuesMock.mockResolvedValueOnce([
      claphamVenue("anchor-venue", 0), claphamVenue("listed-1", 1), claphamVenue("outside-list", 2),
    ]);
    const response = await generate({ intake: intake(),
      anchor: { ...ANCHOR, venueIds: ["anchor-venue", "listed-1", "missing"] } });
    const body = await response.json();
    expect(body.outcome).toBe("anchor-conflict");
    expect(body.stops).toEqual([]);
    expect(body.groundingProof).toBeUndefined();
  });

  it("handles an accepted Venue by default and returns it first with a valid V2 proof", async () => {
    resolvePlanningAnchorMock.mockResolvedValue(resolved("anchor-venue"));
    loadConciergeVenuesMock.mockResolvedValueOnce([
      claphamVenue("anchor-venue", 0, { cheapestPrice: 5 }),
      claphamVenue("companion-1", 1, { cheapestPrice: 4 }),
      claphamVenue("companion-2", 2, { cheapestPrice: 4 }),
      claphamVenue("companion-3", 3, { cheapestPrice: 6 }),
    ]);
    const response = await generate({ intake: intake(), anchor: ANCHOR });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      grounded: true, outcome: "route", anchored: true, routeReady: true,
      anchorVenueId: "anchor-venue", anchorSource: "near",
    });
    expect(body.stops[0].venueId).toBe("anchor-venue");
    expect(body.stops[0].alternatives).toEqual([]);
    expect(body.nightArea.gate.passed).toBe(false);
    expect(body.planningConfidence.provenance.some((source: { kind: string }) => source.kind === "night_area_review")).toBe(false);
    expect(body.stops[0].provenance.some((source: { kind: string }) => source.kind === "night_area_review")).toBe(false);
    const verdict = verifyAnchoredPlanGroundingProofV2(
      body.groundingProof,
      body.stops.map((stop: { venueId: string }) => stop.venueId),
      body.operationKey,
    );
    expect(verdict).toMatchObject({ ok: true, anchored: true, outcome: "route", anchorVenueId: "anchor-venue" });
  });

  it("keeps corroborated wine evidence in an anchor-only draft", async () => {
    const now = Date.now();
    resolvePlanningAnchorMock.mockResolvedValue(resolved("anchor-venue"));
    loadConciergeVenuesMock.mockResolvedValueOnce([claphamVenue("anchor-venue", 0)]);
    categoryIndexMock.mockResolvedValueOnce({
      prices: [{ venueId: "anchor-venue", drinkCategory: "wine", priceGbp: 6.75,
        submittedAt: now, source: "community", corroborations: 2 }],
      degraded: false, truncated: false,
    });
    const response = await generate({ query: "Quiet wine in Clapham for 2", anchor: ANCHOR });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.outcome).toBe("anchor-only");
    expect(body.stops).toHaveLength(1);
    expect(body.stops[0]).toMatchObject({
      estimatedPintPricePence: null, priceEvidence: null,
      selectedDrinkPriceEvidence: { category: "wine", pence: 675, serving: null,
        source: "community", reportedAt: new Date(now).toISOString() },
    });
  });

  it("returns anchor-only when companions are insufficient", async () => {
    resolvePlanningAnchorMock.mockResolvedValue(resolved("anchor-venue"));
    loadConciergeVenuesMock.mockResolvedValueOnce([
      claphamVenue("anchor-venue", 0),
      claphamVenue("companion-1", 1),
    ]);
    const response = await generate({ intake: intake(), anchor: ANCHOR });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      grounded: true, outcome: "anchor-only", anchored: true, routeReady: false,
      reason: "ANCHOR_COMPANIONS_INSUFFICIENT", anchorVenueId: "anchor-venue",
    });
    expect(body.stops).toHaveLength(1);
    expect(body.stops[0].venueId).toBe("anchor-venue");
    expect(body.nightArea.gate.passed).toBe(false);
    expect(body.stops[0].provenance.some((source: { kind: string }) => source.kind === "night_area_review")).toBe(false);
    const verdict = verifyAnchoredPlanGroundingProofV2(body.groundingProof, ["anchor-venue"], body.operationKey);
    expect(verdict).toMatchObject({ ok: true, outcome: "anchor-only", anchored: true });
  });

  it("surfaces a resolver conflict as an anchor-conflict outcome", async () => {
    resolvePlanningAnchorMock.mockResolvedValue({
      status: "conflict", code: "ANCHOR_AREA_CONFLICT", message: "outside area",
    });
    const response = await generate({ intake: intake(), anchor: ANCHOR });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      grounded: false, outcome: "anchor-conflict", anchored: true, routeReady: false,
      stops: [], reason: "ANCHOR_AREA_CONFLICT",
    });
  });

  it.each([
    ["safety", false], ["exclusions", false], ["safety", true], ["exclusions", true],
  ] as const)("names the %s rule when preparation removes the anchor (imported: %s)", async (requirement, imported) => {
    resolvePlanningAnchorMock.mockResolvedValue(resolved("anchor-venue"));
    if (requirement === "safety") reviewedAvoidSignal("anchor-venue");
    loadConciergeVenuesMock.mockResolvedValueOnce([
      claphamVenue("anchor-venue", 0, { promoted: requirement === "exclusions" }),
      claphamVenue("companion-1", 1), claphamVenue("companion-2", 2),
    ]);
    const response = await generate({ intake: intake(), anchor: imported
      ? { ...ANCHOR, venueIds: ["anchor-venue", "companion-1", "companion-2"] }
      : ANCHOR });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      grounded: false, outcome: "anchor-conflict", routeReady: false, stops: [],
      reason: "ANCHOR_ROUTE_CONFLICT",
    });
    expect(body.groundingProof).toBeUndefined();
    expect(body.message).toMatch(requirement === "safety" ? /safety/i : /excluded/i);
  });

  it("keeps excluded companions out of stops, swaps and ending suggestions", async () => {
    resolvePlanningAnchorMock.mockResolvedValue(resolved("anchor-venue"));
    reviewedAvoidSignal("unsafe-pub");
    loadConciergeVenuesMock.mockResolvedValueOnce([
      claphamVenue("anchor-venue", 0),
      claphamVenue("companion-1", 1), claphamVenue("companion-2", 2),
      claphamVenue("promoted-pub", 3, { promoted: true }), claphamVenue("unsafe-pub", 4),
      claphamVenue("companion-3", 5), claphamVenue("companion-4", 6),
    ]);
    const response = await generate({ query: "Four of us after work in Clapham, cheap and lively", anchor: ANCHOR });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.outcome).toBe("route");
    const offeredIds = [
      ...body.stops.flatMap((stop: { venueId: string; alternatives: { venueId: string }[] }) =>
        [stop.venueId, ...stop.alternatives.map(({ venueId }) => venueId)]),
      ...body.endingRecommendations.flatMap((ending: { options: { id: string }[] }) => ending.options.map(({ id }) => id)),
    ];
    expect(offeredIds).not.toContain("promoted-pub");
    expect(offeredIds).not.toContain("unsafe-pub");
  });

  it("returns a route conflict when the anchor is absent from the area candidates", async () => {
    resolvePlanningAnchorMock.mockResolvedValue(resolved("anchor-venue"));
    loadConciergeVenuesMock.mockResolvedValueOnce([
      claphamVenue("companion-1", 1),
      claphamVenue("companion-2", 2),
      claphamVenue("companion-3", 3),
    ]);
    const response = await generate({ intake: intake(), anchor: ANCHOR });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      grounded: false, outcome: "anchor-conflict", reason: "ANCHOR_ROUTE_CONFLICT",
    });
  });

  it("names the area conflict when the accepted pub sits outside the requested area", async () => {
    const anchor = resolved("anchor-venue");
    resolvePlanningAnchorMock.mockResolvedValue({
      ...anchor,
      canonical: { ...anchor.canonical, nightAreaSlug: "stoke-newington", coordinates: { lat: 51.561, lng: -0.074 } },
    });
    loadConciergeVenuesMock.mockResolvedValueOnce([
      claphamVenue("companion-1", 1),
      claphamVenue("companion-2", 2),
      claphamVenue("companion-3", 3),
    ]);
    const response = await generate({ intake: intake(), anchor: ANCHOR });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      grounded: false, outcome: "anchor-conflict", routeReady: false, stops: [],
      reason: "ANCHOR_AREA_CONFLICT",
    });
    expect(body.message).toMatch(/Clapham/);
  });
});
