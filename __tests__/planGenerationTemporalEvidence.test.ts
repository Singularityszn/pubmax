import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const REQUEST_NOW = Date.parse("2026-07-20T12:00:00.000Z");

const { currentEvent, routeWideEvent, loadConciergeVenuesMock } = vi.hoisted(() => ({
  currentEvent: {
    id: "music:venue-3:20260720",
    venueId: "venue-3",
    placeName: "Venue venue-3",
    kind: "music" as const,
    startsAt: "2026-07-20T17:00:00.000Z",
    endsAt: "2026-07-20T18:30:00.000Z",
    title: "Current Monday music",
    source: { label: "Venue programme", url: "https://venue.example/music" },
    observedAt: "2026-07-20T10:00:00.000Z",
    confidence: "confirmed" as const,
  },
  routeWideEvent: {
    id: "music:venue-3:20260720-route-wide",
    venueId: "venue-3",
    placeName: "Venue venue-3",
    kind: "music" as const,
    startsAt: "2026-07-20T16:00:00.000Z",
    endsAt: "2026-07-20T21:00:00.000Z",
    title: "Route-wide Monday music",
    source: { label: "Venue programme", url: "https://venue.example/route-wide-music" },
    observedAt: "2026-07-20T10:00:00.000Z",
    confidence: "confirmed" as const,
  },
  loadConciergeVenuesMock: vi.fn(),
}));

vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: vi.fn(async () => false) };
});
vi.mock("@/lib/concierge/venues.server", () => ({
  loadConciergeVenues: loadConciergeVenuesMock,
}));
vi.mock("@/lib/whatsOnStore", () => ({
  loadBaselineWhatsOn: () => [currentEvent, routeWideEvent],
}));
vi.mock("@/lib/planGenerationSelection.server", () => ({
  selectPlanGenerationCandidates: vi.fn(async (candidates: unknown[]) => ({
    ok: true,
    legacy: true,
    chosen: candidates.slice(0, 3),
  })),
}));
vi.mock("@/public/data/weather/latest.json", () => ({
  default: {
    version: 1,
    generatedAt: "2026-07-20T11:55:00.000Z",
    observations: [{
      nightArea: "clapham",
      observedAt: "2026-07-20T11:55:00.000Z",
      expiresAt: "2026-07-20T23:00:00.000Z",
      condition: "Clear",
      feelsLikeC: 20,
      precipitationProbabilityPct: 5,
      windKph: 6,
      source: {
        sourceUrl: "https://weather.example/current",
        publisher: "Current Weather",
        publishedAt: "2026-07-20T11:55:00.000Z",
      },
    }],
  },
}));
vi.mock("@/public/data/night_signals/latest.json", () => ({
  default: {
    version: 1,
    generatedAt: "2026-07-20T11:30:00.000Z",
    claims: [
      {
        id: "signal:venue-4:current",
        kind: "event",
        entity: { type: "venue", id: "venue-4" },
        claim: "A reviewed current signal favours venue 4.",
        sourceUrl: "https://venue.example/current-signal",
        publisher: "Venue Example",
        publishedAt: "2026-07-20T10:00:00.000Z",
        observedAt: "2026-07-20T10:30:00.000Z",
        expiresAt: "2026-07-20T22:00:00.000Z",
        confidence: 0.9,
        reviewState: "approved",
        verification: "manual_review",
        routeEffect: "boost",
        corroboratingSources: [],
        reviewedAt: "2026-07-20T11:00:00.000Z",
        reviewAuthority: "operations",
      },
      {
        id: "safety:venue-1:current",
        kind: "transport",
        entity: { type: "venue", id: "venue-1" },
        claim: "A reviewed current safety issue excludes venue 1.",
        sourceUrl: "https://venue.example/current-safety",
        publisher: "Venue Example",
        publishedAt: "2026-07-20T10:00:00.000Z",
        observedAt: "2026-07-20T10:30:00.000Z",
        expiresAt: "2026-07-20T22:00:00.000Z",
        confidence: 0.9,
        reviewState: "approved",
        verification: "manual_review",
        routeEffect: "avoid",
        corroboratingSources: [],
        reviewedAt: "2026-07-20T11:00:00.000Z",
        reviewAuthority: "operations",
      },
    ],
  },
}));

import { POST } from "@/app/api/plans/generate/route";
import type { ConciergeVenue } from "@/lib/concierge/rank";
import { planTemporalEvidence } from "@/lib/planGenerationTemporalEvidence";
import { buildPlanGenerationIntakeBody, createPlanIntakeDraft, defaultLondonStartInput, type PlanIntakeHandoff } from "@/lib/planIntake";
import { readPlanGroundingClaims } from "@/lib/planGrounding.server";

type GeneratedBody = {
  inferredContext: { daypart: string };
  contextFieldSources: { daypart: string };
  groundingProof: string;
  operationKey: string;
  weatherEvidence: null | { kind: string; source: { publisher: string } };
  contextEffects: string[];
  nightSignalClaims: Array<{ id: string }>;
  stops: Array<{
    venueId: string;
    evidence: string[];
    provenance: Array<{ label: string }>;
  }>;
};

function venue(id: string, options: Partial<ConciergeVenue> = {}): ConciergeVenue {
  const index = Number(id.replace(/\D/g, ""));
  return {
    id,
    name: `Venue ${id}`,
    area: "Lambeth",
    lat: 51.462 + index * 0.001,
    lng: -0.138 + index * 0.001,
    cheapestPrice: 5,
    amenities: {
      beerGarden: false,
      cocktails: false,
      food: false,
      liveSports: false,
      liveMusic: false,
    },
    nearWater: false,
    hasStory: false,
    canonical: true,
    ...options,
  };
}

function intake(exactStartIso: string): PlanIntakeHandoff {
  return {
    version: 1,
    area: { kind: "night-patch", id: "clapham" },
    timeWindow: {
      id: "after-work",
      start: "17:30",
      end: "20:30",
      exactStartIso,
    },
    groupSize: 1,
    budget: { tier: "standard", limitPence: null },
    accessibilityNeeds: [],
    skipped: [],
  };
}

async function generate(body: object): Promise<{ response: Response; body: GeneratedBody }> {
  const response = await POST(new Request("http://localhost/api/plans/generate", {
    method: "POST",
    body: JSON.stringify(body),
  }));
  return { response, body: await response.json() as GeneratedBody };
}

describe("Plan generation temporal evidence", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(REQUEST_NOW);
    loadConciergeVenuesMock.mockReset();
    loadConciergeVenuesMock.mockResolvedValue([
      venue("venue-1"),
      venue("venue-2", { amenities: { beerGarden: true, cocktails: false, food: false, liveSports: false, liveMusic: false } }),
      venue("venue-3"),
      venue("venue-4"),
    ]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the automatic scheduled daypart with proof dated at the request clock", async () => {
    const request = buildPlanGenerationIntakeBody(createPlanIntakeDraft(), "Quiet in Clapham for 4, not pricey", null, {}, null, "2026-07-20T17:00:00.000Z");
    const { response, body } = await generate(request);
    expect(response.status, JSON.stringify(body)).toBe(200);
    expect(defaultLondonStartInput(new Date(REQUEST_NOW))).toBe("2026-07-20T18:00");
    expect(body.inferredContext.daypart).toBe("after_work");
    expect(body.contextFieldSources.daypart).toBe("default");
    const claims = readPlanGroundingClaims(body.groundingProof, body.stops.map((stop) => stop.venueId), body.operationKey);
    expect(claims?.issuedAt).toBe(REQUEST_NOW);
    expect(request.context).not.toHaveProperty("daypart");
    expect(request.intake.timeWindow).toBeNull();
    expect(body.weatherEvidence).toBeNull();
  });

  it("uses scheduled evidence that overlaps a dated route but omits current-only weather", async () => {
    const { response, body } = await generate({
      query: "A beer garden with live music in Clapham",
      intake: intake("2026-07-20T16:30:00.000Z"),
    });

    expect(response.status, JSON.stringify(body)).toBe(200);
    expect(body.weatherEvidence).toBeNull();
    expect(body.nightSignalClaims).toEqual([
      expect.objectContaining({ id: "signal:venue-4:current" }),
    ]);
    expect(body.stops.map((stop: { venueId: string }) => stop.venueId)).not.toContain("venue-1");
    expect(body.stops.map((stop: { venueId: string }) => stop.venueId)).toContain("venue-4");
    const venueThreeEvidence = body.stops.find((stop: { venueId: string }) => stop.venueId === "venue-3")?.evidence ?? [];
    expect(venueThreeEvidence).toContain("Tonight: Route-wide Monday music (confirmed)");
    expect(venueThreeEvidence).not.toContain("Tonight: Current Monday music (confirmed)");
  });

  it("uses only the scheduled hours for dated and start-only Plans", async () => {
    const { getCache } = await import("@vercel/functions");
    const cache = getCache({ namespace: "night-weather-v1" });
    const hours = Array.from({ length: 175 }, (_, i) => [18, i === 9 ? 80 : 5, 0]);
    await cache.set("clapham", {
      nightArea: "clapham", fetchedAt: REQUEST_NOW, firstHour: REQUEST_NOW, hours,
      sourceUrl: "https://api.open-meteo.com/v1/forecast?timezone=UTC",
    });
    try {
      const query = "A beer garden in Clapham";
      const start = "2026-07-20T16:30:00.000Z";
      const dated = await generate({ query, intake: intake(start) });
      expect(dated.body.weatherEvidence).toMatchObject({ kind: "warm-dry", validFrom: start });
      const automatic = await generate({ query, planStartIso: start });
      expect(automatic.body.weatherEvidence).toMatchObject({ kind: "rainy", validUntil: "2026-07-20T22:30:00.000Z" });
      expect(automatic.body.weatherEvidence).not.toHaveProperty("observedAt");
      expect(automatic.body.stops[0]?.provenance).toContainEqual(expect.objectContaining({
        label: "Open-Meteo forecast: rain possible", asOf: "2026-07-20T12:00:00.000Z",
      }));
    } finally {
      await cache.delete("clapham");
    }
  });

  it("leaves tonight's events and notes out of a Plan for a later night", async () => {
    const cited = (body: GeneratedBody) => JSON.stringify([body.nightSignalClaims, body.stops.map((stop) => stop.evidence)]);
    const tonight = await generate({ query: "Live music tonight in Clapham" });
    expect(cited(tonight.body)).toContain("Route-wide Monday music");
    expect(cited(tonight.body)).toContain("signal:venue-4:current");
    // The words name the night, or the planner sends the start that it took from them.
    for (const later of [
      { query: "Live music tomorrow in Clapham" },
      { query: "Live music in Clapham", planStartIso: "2026-07-21T18:00:00.000Z" },
    ]) {
      const { response, body } = await generate(later);
      expect(response.status, JSON.stringify(body)).toBe(200);
      expect(cited(body)).not.toMatch(/Monday music|signal:/);
      // Tonight's safety note is about tonight.
      expect(body.stops.map((stop) => stop.venueId)).toContain("venue-1");
    }
  });

  it("keeps partial avoid claims as a conservative fence but rejects partial boosts", () => {
    const claim = (id: string, routeEffect: "avoid" | "boost") => ({
      id,
      kind: "transport",
      entity: { type: "venue", id: `venue-${id}` },
      claim: `${routeEffect} claim`,
      sourceUrl: "https://venue.example/signal",
      publisher: "Venue Example",
      publishedAt: "2026-07-20T10:00:00.000Z",
      observedAt: "2026-07-20T10:30:00.000Z",
      expiresAt: "2026-07-20T18:00:00.000Z",
      confidence: 0.9,
      reviewState: "approved",
      verification: "manual_review",
      routeEffect,
      corroboratingSources: [],
      reviewedAt: "2026-07-20T11:00:00.000Z",
      reviewAuthority: "operations",
    });
    const result = planTemporalEvidence({
      weatherSnapshot: { version: 1, generatedAt: "2026-07-20T11:00:00.000Z", observations: [] },
      nightSignalSnapshot: {
        version: 1,
        generatedAt: "2026-07-20T11:30:00.000Z",
        claims: [claim("avoid", "avoid"), claim("boost", "boost")],
      },
      whatsOnRows: [],
      nightArea: "clapham",
      requestNow: REQUEST_NOW,
      routeWindow: {
        startsAt: "2026-07-20T16:30:00.000Z",
        endsAt: "2026-07-20T20:30:00.000Z",
      },
    });

    expect(result.signalClaims.map((item) => item.id)).toEqual(["avoid"]);
  });
});
