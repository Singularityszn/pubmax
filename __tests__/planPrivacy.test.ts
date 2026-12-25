import { describe, expect, it } from "vitest";

import type { PlanState } from "@/lib/plan";
import { NIGHT_AREAS } from "@/lib/nightAreas";
import {
  buildPlanPrivacyPreview,
} from "@/lib/planPrivacy";
import { defined } from "@/__tests__/helpers/defined";

const AREA = defined(NIGHT_AREAS[0]);

function planState(overrides: Partial<PlanState> = {}): PlanState {
  return {
    plan: {
      id: "11111111-1111-4111-8111-111111111111",
      title: "Dave's stag do — SECRET ROUTE",
      startTime: "2026-07-24T19:00:00.000Z",
      createdAt: "2026-07-24T12:00:00.000Z",
      status: "ready",
      outcome: "route",
      routeReadyAt: "2026-07-24T12:00:00.000Z",
    },
    stops: [
      { venueId: "venue-the-dove", venueName: "The Dove", position: 0 },
      { venueId: "venue-the-anchor", venueName: "The Anchor", position: 1 },
      { venueId: "venue-the-crown", venueName: "The Crown", position: 2 },
    ],
    crew: [
      { id: "c1", name: "Dave" },
      { id: "c2", name: "Priya" },
    ] as PlanState["crew"],
    context: { nightArea: AREA.slug, accessibility: ["step-free", "quiet space"] } as PlanState["context"],
    actions: [],
    ending: null,
    ...overrides,
  };
}

describe("buildPlanPrivacyPreview", () => {
  it("exposes exactly the safe signals and names no Venue", () => {
    const preview = buildPlanPrivacyPreview(planState());
    expect(preview).toEqual({
      visibility: "preview",
      hostDisplayName: "Dave",
      areaName: AREA.name,
      startLabel: expect.any(String),
      stopCount: 3,
      vibeLabel: null,
      accessibilitySummary: "step-free, quiet space",
      routeReady: true,
    });
  });
});
