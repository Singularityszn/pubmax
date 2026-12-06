import { describe, expect, it } from "vitest";

import { parsePlanDraftEnvelope } from "@/lib/planDraft";
import { arbitratePlanDrafts } from "@/lib/planDraftArbitration";
import { createPlanningIntent } from "@/lib/planningIntent";

const NOW = Date.parse("2026-07-24T12:00:00.000Z");
const START = "2026-07-24T20:00:00.000Z";

describe("a What's on pub that meets an existing Plan", () => {
  it.each([["tonight", null], ["near", START]] as const)("a %s pub set aside by a Plan with no start leaves the start at %s", (source, expected) => {
    const plan = parsePlanDraftEnvelope(null, JSON.stringify({
      title: "Friday Plan", creatorName: "K", startTime: "", conciergeQuery: "Quiet pints",
      stops: [{ key: 1, venueId: "venue-a", venueName: "Venue A" }],
    }), NOW);
    const planningIntent = createPlanningIntent({
      source, cityId: "london", acceptedVenueId: "venue-intent", acceptedArea: null, startsAt: START,
      displayEvidence: { kind: "directory", observedAt: null },
    }, NOW);
    const result = arbitratePlanDrafts({ planDraft: plan, planningIntent });
    expect(result.acceptedVenueId.value).toBe("venue-a");
    expect(result.startsAt.value).toBe(expected);
  });
});
