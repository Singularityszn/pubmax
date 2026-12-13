import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { inviteCostPerHead, type InviteStop } from "@/lib/planInvitePreview.server";
import type { PlanState } from "@/lib/plan";

const stop = (venueId: string, priceGbp: number | null): InviteStop => ({
  venueId,
  venueName: venueId,
  position: 0,
  listedPint: priceGbp === null ? null : { pence: Math.round(priceGbp * 100), sourceUrl: null, sourceLabel: null, observedAt: null },
  coordinates: null,
  address: null,
});

function plan(overrides: Partial<PlanState> = {}): PlanState {
  return {
    plan: { id: "plan-1", title: "Friday crawl", startTime: "2026-12-11T19:00:00.000Z", createdAt: "2026-12-01T10:00:00.000Z" },
    stops: [], crew: [], context: null, actions: [], ending: null,
    ...overrides,
  };
}

describe("invite cost per head", () => {
  it("adds one listed pint price per stop and fails closed when a stop has no price", () => {
    const state = plan({ stops: [{ venueId: "one", venueName: "One", position: 0 }, { venueId: "two", venueName: "Two", position: 1 }] });
    expect(inviteCostPerHead(state, [stop("one", 5.2), stop("two", 6.1)])).toBe("£11.30 a head");
    expect(inviteCostPerHead(state, [stop("one", 5.2), stop("two", null)])).toBeNull();
  });
});
