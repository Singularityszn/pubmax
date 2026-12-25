import { describe, expect, it } from "vitest";

import {
  advanceNightCrawl,
  classifyActionOutcome,
  nightCrawlActionPayload,
  nightCrawlHandoffTarget,
  nightCrawlHero,
  nightCrawlIdempotencyScope,
  reconcileNightCrawlAction,
} from "@/lib/nightCrawl";
import type { PlanActionDTO, PlanStopDTO } from "@/lib/plan";

function stop(position: number, name = `Pub ${position}`): PlanStopDTO {
  return { venueId: `venue-${position}`, venueName: name, position };
}

function action(type: PlanActionDTO["type"], stopPosition: number): PlanActionDTO {
  return { id: `${type}-${stopPosition}`, type, stopPosition, ending: null, createdAt: "2026-07-21T22:00:00.000Z" };
}

const THREE = [stop(0, "The Southampton Arms"), stop(1, "The Bull & Last"), stop(2, "The Pineapple")];

describe("nightCrawlHero + advance (hero advances on arrived/skip)", () => {
  it("advances the cursor one stop so the next hero takes over", () => {
    const next = advanceNightCrawl(0, THREE.length);
    expect(next).toBe(1);
    expect(nightCrawlHero(THREE, next)?.venueName).toBe("The Bull & Last");
  });
});

describe("nightCrawlHandoffTarget", () => {
  it("keeps non-final, failed, and held offline actions in Crawl mode", () => {
    expect(
      nightCrawlHandoffTarget({
        stops: THREE,
        actions: [action("arrived", 0), action("arrived", 1)],
        stopPosition: 1,
        outcome: "confirmed",
      }),
    ).toBe("crawl");
    expect(
      nightCrawlHandoffTarget({
        stops: THREE,
        actions: [action("arrived", 2)],
        stopPosition: 2,
        outcome: "rejected",
      }),
    ).toBe("crawl");
    expect(
      nightCrawlHandoffTarget({
        stops: THREE,
        actions: [action("arrived", 2)],
        stopPosition: 2,
        outcome: "offline",
      }),
    ).toBe("crawl");
  });

  it("requires one confirmed arrival before opening an ending", () => {
    expect(
      nightCrawlHandoffTarget({
        stops: THREE,
        actions: [action("skipped", 2)],
        stopPosition: 2,
        outcome: "confirmed",
      }),
    ).toBe("arrival_required");
    expect(
      nightCrawlHandoffTarget({
        stops: THREE,
        actions: [action("arrived", 0), action("skipped", 2)],
        stopPosition: 2,
        outcome: "confirmed",
      }),
    ).toBe("ending");
  });
});

describe("action payload + idempotency scope", () => {
  it("builds the POST body against the hero stop's position", () => {
    expect(nightCrawlActionPayload("arrived", stop(1), 3)).toEqual({ type: "arrived", stopPosition: 1, expectedRouteRevision: 3, venueId: stop(1).venueId });
    expect(nightCrawlActionPayload("skipped", stop(2), 3)).toEqual({ type: "skipped", stopPosition: 2, expectedRouteRevision: 3, venueId: stop(2).venueId });
  });

  it("scopes idempotency per plan, action, and position (stable per tap, distinct across taps)", () => {
    const a = nightCrawlIdempotencyScope("plan-1", "arrived", 1);
    expect(a).toBe(nightCrawlIdempotencyScope("plan-1", "arrived", 1));
    expect(a).not.toBe(nightCrawlIdempotencyScope("plan-1", "skipped", 1));
    expect(a).not.toBe(nightCrawlIdempotencyScope("plan-1", "arrived", 2));
    expect(a).not.toBe(nightCrawlIdempotencyScope("plan-2", "arrived", 1));
  });
});

describe("classifyActionOutcome + optimistic reconciliation", () => {
  it.each([
    ["arrived", "network"],
    ["skipped", 503],
    ["arrived", 400],
  ] as const)(
    "rolls back a failed %s action, clears its optimistic mark, and shows honest retry copy",
    (type, statusOrError) => {
      const outcome = classifyActionOutcome(statusOrError);
      const result = reconcileNightCrawlAction({
        outcome,
        type,
        venueName: "The Bull & Last",
        stopPosition: 0,
        previousCursor: 0,
        optimisticCursor: 1,
        optimistic: { 0: type },
      });

      expect(result).toEqual({
        cursor: 0,
        optimistic: {},
        note: {
          text: outcome === "forbidden"
            ? "You do not have permission to update this plan. Ask the host to check in or skip the stop."
            : outcome === "rejected"
              ? "That update was rejected. Open the full plan to check the route."
              : "That did not save. Try again when you have signal.",
          tone: outcome,
        },
      });
    },
  );
});

describe("nightCrawlActionNote (value-first, no apology-first, plain British)", () => {
  it("keeps a queued offline advance and marks the note as pending", () => {
    const result = reconcileNightCrawlAction({
      outcome: "offline",
      type: "arrived",
      venueName: "The Bull & Last",
      stopPosition: 0,
      previousCursor: 0,
      optimisticCursor: 1,
      optimistic: { 0: "arrived" },
      queued: true,
    });
    expect(result.cursor).toBe(1);
    expect(result.optimistic).toEqual({ 0: "arrived" });
    expect(result.note?.tone).toBe("pending");
    expect(result.note?.text).not.toMatch(/will sync/i);
  });
});
