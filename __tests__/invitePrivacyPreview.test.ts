import { describe, expect, it } from "vitest";

import { buildInvitePrivacyPreview } from "@/lib/invitePrivacyPreview";
import type { PlanState } from "@/lib/plan";

function makePlanState(overrides: Partial<PlanState> = {}): PlanState {
  return {
    plan: {
      id: "00000000-0000-4000-8000-000000000001",
      title: "Friday Night Out",
      startTime: "2026-07-18T19:00:00.000Z",
      createdAt: "2026-07-15T12:00:00.000Z",
      routeRevision: 1,
      status: "ready",
    },
    stops: [
      { venueId: "venue-secret-1", venueName: "The Hidden Arms", position: 0 },
      { venueId: "venue-secret-2", venueName: "The Undisclosed Tap", position: 1 },
      { venueId: "venue-secret-3", venueName: "Mystery Cellar Bar", position: 2 },
    ],
    crew: [
      { id: "member-1", name: "Alice", status: "in", joinedAt: "2026-07-15T12:00:00.000Z", updatedAt: "2026-07-15T12:00:00.000Z" },
      { id: "member-2", name: "Bob", status: "in", joinedAt: "2026-07-15T12:01:00.000Z", updatedAt: "2026-07-15T12:01:00.000Z" },
    ],
    context: {
      nightArea: "shoreditch",
      daypart: "evening",
      partyType: "friends",
      groupSize: 4,
      budget: "standard",
      budgetLimitPence: null,
      zeroProof: false,
      wetherspoonsPreferred: false,
      atmosphere: ["lively"],
      foodNeeds: [],
      accessibility: ["step-free"],
      transportConstraints: [],
    },
    actions: [],
    ending: null,
    ...overrides,
  };
}

describe("buildInvitePrivacyPreview", () => {
  it("reports the stop count without exposing any venue names", () => {
    const result = buildInvitePrivacyPreview(makePlanState());
    expect(result.stopCount).toBe(3);
    // The DTO must not carry any venueId or venueName fields
    const keys = Object.keys(result);
    expect(keys).not.toContain("venueId");
    expect(keys).not.toContain("venueName");
    expect(keys).not.toContain("stops");
    const serialised = JSON.stringify(result);
    expect(serialised).not.toContain("venue-secret");
    expect(serialised).not.toContain("Hidden Arms");
    expect(serialised).not.toContain("Undisclosed");
    expect(serialised).not.toContain("Mystery Cellar");
  });
});
