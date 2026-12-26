import { afterEach, describe, expect, it, vi } from "vitest";

import { inferNightContext, cleanNightContext } from "@/lib/nightPlanning";
import { buildCrawlMapHref } from "@/lib/crawlUrl";
import { planScoringDrinkCategory } from "@/lib/planGenerationRanking";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { inviteDetails, inviteCostPerHead, type InviteStop } from "@/lib/planInviteDetails";
import type { PlanState } from "@/lib/plan";

const stop = (venueId: string, priceGbp: number | null): InviteStop => ({
  venueId,
  venueName: venueId,
  position: 0,
  listedPint: priceGbp === null ? null : { pence: Math.round(priceGbp * 100), observedAt: null },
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
  afterEach(() => { vi.useRealTimers(); });

  it.each([
    ["a pint of lemonade", "pint"],
    ["a half-pint of lager", "half"],
    ["half a pint of lager", "half"],
    ["a bottle of beer", "bottle"],
    ["lager by the bottle", "bottle"],
    ["a half lager", "half"],
    ["a half of bitter", "half"],
    ["a pitcher of beer", "pitcher"],
    ["a single whisky", "single"],
  ])("rejects generic prices for %s from inference through the saved map link", (order, serving) => {
    const context = cleanNightContext(inferNightContext(`${order} in Camden`).context)!;
    expect(context.drinkServing).toBe(serving);
    expect(planUsesPintPrices(context)).toBe(false);
    expect(planScoringDrinkCategory(context)).toBeNull();
    const stops = ["one", "two"].map((venueId, position) => ({
      venueId, venueName: venueId, position,
      selectedDrinkPriceEvidence: {
        category: "soft-drink" as const, pence: 300 + position * 100, serving: null,
        source: "community" as const, reportedAt: "2026-12-01T00:00:00.000Z",
      },
    }));
    const state = plan({ context, stops });
    expect(inviteCostPerHead(state, [stop("one", 5), stop("two", 5)])).toBeNull();
    const card = inviteDetails(state, []);
    expect(buildCrawlMapHref(["one", "two"], card.drink)).toContain("routeDrink=other");
  });

  it.each(["a single pint", "a pint at Cock and Bottle", "a pint and half a pizza"])("keeps the requested pint for %s", (order) => {
    const context = inferNightContext(`${order} in Camden`).context;
    expect(context.drinkServing).toBe("pint");
    expect(planUsesPintPrices(context)).toBe(true);
  });

  it("keeps a personal pint when another serving is refused or belongs to a friend", () => {
    for (const query of ["I want a pint, not half a pint of lemonade", "I want a pint with lime then my friend wants half a lager"]) {
      expect(planUsesPintPrices(inferNightContext(query).context)).toBe(true);
    }
  });

  it("uses confirmed prices only after a reorder and keeps the public pint date", () => {
    const observedAt = "2026-12-01T00:00:00.000Z";
    const state = plan({ stops: [
      { venueId: "one", venueName: "One", position: 1 },
      { venueId: "two", venueName: "Two", position: 0,
        listedPint: { pence: 500, observedAt, sourceLabel: "private", sourceUrl: null } },
    ] });
    expect(inviteDetails(state, [stop("one", 5), stop("two", 5)], "initial").costPence).toBe(1000);
    const card = inviteDetails(state, [{ ...stop("one", 5), address: "Camden" }, stop("two", 5)]);
    expect(card.costPence).toBeNull();
    expect(card.stops[0]?.listedPint).toEqual({ pence: 500, observedAt });
    expect(card.stops[1]).toMatchObject({ venueId: "one", address: "Camden", listedPint: null });
  });

  it("dates individual reports without claiming a cost per head for unknown servings", () => {
    const context = cleanNightContext(inferNightContext("wine in Camden").context)!;
    const stops = ["one", "two"].map((venueId, position) => ({
      venueId, venueName: venueId, position,
      selectedDrinkPriceEvidence: {
        category: "wine" as const, pence: 500 + position * 100, serving: null,
        source: "community" as const, reportedAt: "2026-09-25T23:30:00.000Z",
      },
    }));
    const card = inviteDetails(plan({ context, stops }), [stop("one", 5), stop("two", 6)], "initial");
    expect(card.costPence).toBeNull();
    expect(card.stops[0]?.drinkReport).toBe("Wine £5.00. Reported 26 September 2026.");
    expect(JSON.stringify(card)).not.toContain("23:30");
    const glass = inviteDetails(plan({ context: { ...context, drinkServing: "glass" }, stops }), []);
    expect(glass.stops[0]?.drinkReport).toBeNull();
  });

  it("adds one listed pint price per stop and fails closed when a stop has no price", () => {
    const state = plan({ stops: [{ venueId: "one", venueName: "One", position: 0 }, { venueId: "two", venueName: "Two", position: 1 }] });
    expect(inviteCostPerHead(state, [stop("one", 5.2), stop("two", 6.1)])).toBe("£11.30 a head");
    expect(inviteCostPerHead(state, [stop("one", 5.2), stop("two", null)])).toBeNull();
  });

  it("adds Irish stops in euros and leaves a cross-border trip without a combined total", () => {
    const stops = [stop("venue-ie-w294962764", 8.63), { ...stop("venue-ie-n10013398691", 8.80), position: 1 }];
    const state = plan({ stops: stops.map(({ venueId, venueName, position }) => ({ venueId, venueName, position })) });
    expect(inviteCostPerHead(state, stops)).toBe("€17.43 a head");
    expect(inviteCostPerHead(state, [stops[0]!, stop("venue-uk-w480852126", 6.90)])).toBeNull();
  });

  it("keeps a closed pub and its price in a night that is over or at a stop the group reached", () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-21T21:00:00.000Z"), toFake: ["Date"] });
    const stops = ["one", "venue-1fabngq", "three"].map((venueId, position) => ({ venueId, venueName: venueId, position }));
    const venues = stops.map(({ venueId, position }) => ({ ...stop(venueId, position + 2), position }));
    const night = (startTime: string, status: "ready" | "active", arrivedAt?: number) => {
      const state = plan({
        stops,
        actions: arrivedAt === undefined ? [] : [{ id: "a", type: "arrived", stopPosition: arrivedAt, ending: null, createdAt: startTime }],
      });
      const card = inviteDetails({ ...state, plan: { ...state.plan, startTime, status } }, venues, "initial");
      return [card.costPence, card.stops[1]?.closure];
    };
    const nobodyEndedIt = "2026-08-23T19:00:00.000Z";
    const tonight = "2026-12-21T19:00:00.000Z";
    expect(night(nobodyEndedIt, "ready")).toEqual([900, null]);
    expect(night(nobodyEndedIt, "active", 2)).toEqual([900, null]);
    expect(night(tonight, "active", 1)).toEqual([900, null]);
    expect(night(tonight, "active", 0)).toEqual([600, "Permanently closed"]);
    expect(night("", "ready", 1)).toEqual([900, null]);
    expect(night("", "ready")).toEqual([600, "Permanently closed"]);
  });

  it("never sends a guest to a closed pub, also after the group skipped it", () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-21T21:00:00.000Z"), toFake: ["Date"] });
    const stops = ["venue-1fabngq", "two", "three"].map((venueId, position) => ({ venueId, venueName: venueId, position }));
    const meeting = (startTime: string, ...actions: ["arrived" | "skipped", number][]) => {
      const state = plan({ stops, actions: actions.map(([type, stopPosition]) => ({ id: type + stopPosition, type, stopPosition, ending: null, createdAt: startTime })) });
      const card = inviteDetails({ ...state, plan: { ...state.plan, startTime, status: "active" } }, [], "initial");
      const stop = card.stops.find(({ position }) => position === card.meetingPosition);
      return [stop?.position, stop?.shut, card.stops[0]?.closure];
    };
    const tonight = "2026-12-21T19:00:00.000Z";
    const label = "Permanently closed";
    expect(meeting(tonight)).toEqual([0, label, label]);
    expect(meeting(tonight, ["skipped", 0])).toEqual([1, null, null]);
    expect(meeting(tonight, ["skipped", 0], ["skipped", 1])).toEqual([2, null, null]);
    expect(meeting(tonight, ["arrived", 0])).toEqual([0, null, null]);
    expect(meeting("2026-08-23T19:00:00.000Z", ["skipped", 0])).toEqual([0, null, null]);
  });
});
