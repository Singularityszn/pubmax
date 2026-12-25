import { describe, expect, it } from "vitest";

import { shareCopyForPlan, stopsFromAnswerCards } from "@/components/plan/planPresentation";
import {
  planSummaryRouteUpdateBody,
} from "@/components/plan/PlanSummary";
import type { PlanState } from "@/lib/plan";

const state: PlanState = {
  plan: {
    id: "6ab5ca40-836b-4970-9477-d1779fdd31ab",
    title: "Thursday, sorted",
    startTime: "2026-07-16T17:30:00.000Z",
    createdAt: "2026-07-11T12:00:00.000Z",
    routeRevision: 1,
  },
  stops: [
    { venueId: "v-second", venueName: "The Swan", position: 2 },
    { venueId: "v-first", venueName: "The George", position: 1 },
  ],
  crew: [],
};

describe("planViewModel", () => {
  it("adds a spend band only when every listed stop price is known", () => {
    expect(shareCopyForPlan(state, { listedStopPricesGbp: [4.5, 5.2] })).toBe(
      "Thursday, sorted · Thu 16 Jul at 18:30 · 2 stops · £4.50–£5.20 per pint. Can you make it?",
    );
    expect(shareCopyForPlan(state, { listedStopPricesGbp: [4.5, null] })).toBe(
      "Thursday, sorted · Thu 16 Jul at 18:30 · 2 stops. Can you make it?",
    );
  });
});

describe("selected drink route edits", () => {
  it("submits saved evidence for an unchanged wine stop", () => {
    const evidence = {
      category: "wine" as const, pence: 550, serving: null, source: "community" as const,
      reportedAt: "2026-09-25T12:00:00.000Z",
    };
    expect(planSummaryRouteUpdateBody({
      stops: [
        { venueId: "venue-a", venueName: "A", position: 0, selectedDrinkPriceEvidence: evidence },
        { venueId: "venue-b", venueName: "B", position: 1 },
        { venueId: "venue-c", venueName: "C", position: 2 },
      ],
      expectedRouteRevision: 1,
      authority: null,
    })).toEqual({
      stops: [
        { venueId: "venue-a", venueName: "A", selectedDrinkPriceEvidence: evidence },
        { venueId: "venue-b", venueName: "B" },
        { venueId: "venue-c", venueName: "C" },
      ],
      expectedRouteRevision: 1,
    });
  });
});

describe("stopsFromAnswerCards", () => {
  it("drops a card whose venueId never resolved rather than inventing a stop", () => {
    expect(stopsFromAnswerCards([
      { venueId: "", title: "Some listing with no resolved venue" },
    ])).toEqual([]);
  });
});
