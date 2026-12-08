import { describe, expect, it } from "vitest";

import { sendPlanEditPatch } from "@/components/plan/PlanEditModal";

describe("published crawl edit request", () => {
  it("PATCHes the current plan with its route revision and leaves its invite token live", async () => {
    const inviteToken = "abc123";
    let requestUrl = "";
    let requestInit: RequestInit | undefined;
    await sendPlanEditPatch("plan-1", "host-member-token", {
      routeRevision: 4,
      title: "Friday crawl",
      startTime: "2026-12-11T19:00:00.000Z",
      note: "Meet by the front door",
      drinkCategory: null,
      stops: [{ venueId: "one", venueName: "The First", position: 0 }],
      originalStops: [{ venueId: "one", venueName: "The First", position: 0 }],
      inviteToken,
    }, async (input, init) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response(null, { status: 200 });
    });

    expect(requestUrl).toBe("/api/plans/plan-1");
    expect(requestInit?.method).toBe("PATCH");
    const body = JSON.parse(String(requestInit?.body)) as Record<string, unknown>;
    expect(body.expectedRouteRevision).toBe(4);
    expect(body.planDetails).toEqual({
      title: "Friday crawl",
      startTime: "2026-12-11T19:00:00.000Z",
      note: "Meet by the front door",
      drinkCategory: null,
    });
    expect(body).not.toHaveProperty("inviteToken");
    expect(body.stops).toBeUndefined();
    expect(inviteToken).toBe("abc123");
  });
});
