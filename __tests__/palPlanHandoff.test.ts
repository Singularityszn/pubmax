import { describe, expect, it } from "vitest";

import {
  palDraftAttemptKept,
  palDraftAttempts,
  palDraftAttemptsStopAt,
  palDraftOutcomeLine,
  palDraftRouteLines,
  palPlanDraftFor,
  handPickedAttempt,
  handPickedRouteNote,
  stopOneAnchor,
} from "@/lib/palPlanHandoff";
import { buildPlanGenerationIntakeBody, createPlanIntakeDraft, type PlanGenerationAnchorInput } from "@/lib/planIntake";

const ASK = "Plan a crawl in Clapham for 4, not pricey";
const DRAFT = {
  query: ASK,
  stopIds: ["venue-1fz0jhj", "venue-1ros0mx", "venue-a"],
  stopNames: ["The London and South Western", "Junction (Clapham)", "The A"],
  createdAt: "2026-11-03T12:00:00.000Z",
  origin: "pal",
};
const raw = (patch: Record<string, unknown> = {}) => JSON.stringify({ ...DRAFT, ...patch });

describe("palPlanDraftFor: the drafted crawl rides only with its own ask", () => {
  it("is no draft for an edited ask, a missing ask or a missing draft", () => {
    expect(palPlanDraftFor(raw(), "Plan a crawl in Soho")).toBeNull();
    expect(palPlanDraftFor(raw(), null)).toBeNull();
    expect(palPlanDraftFor(raw(), "  ")).toBeNull();
    expect(palPlanDraftFor(null, ASK)).toBeNull();
    expect(palPlanDraftFor("{not json", ASK)).toBeNull();
  });
});

describe("palDraftAttempts: keep all, then keep the first, then plan from the ask", () => {
  const draft = palPlanDraftFor(raw(), ASK)!;
  const held = { venueId: "venue-held", source: "map-search" as const, acceptedArea: null, startsAt: null };

  it("keeps the accepted first pub when a new draft starts somewhere else", () => {
    const attempts = palDraftAttempts(draft, held);
    const bodies = attempts.map((attempt) => buildPlanGenerationIntakeBody(
      createPlanIntakeDraft(), ASK, null, attempt.context, attempt.anchor,
    ));
    expect(bodies.map((body) => body.anchor?.venueId)).toEqual(["venue-held"]);
    expect(bodies[0]?.anchor).toEqual(held);
    expect(palDraftOutcomeLine(draft, attempts[0]!.keeps, ["The Held Pub", "The Other Pub"]))
      .toBe("Your chosen first pub stays first. The draft does not replace your choice.");
  });

  it.each([
    { origin: "pal", stopCount: null, keepingCount: 2 },
    { origin: "pal", stopCount: 3, keepingCount: 2 },
    { origin: "pal", stopCount: 5, keepingCount: 1 },
    { origin: "map", stopCount: null, keepingCount: 2 },
    { origin: "map", stopCount: 3, keepingCount: 2 },
    { origin: "map", stopCount: 5, keepingCount: 1 },
  ])("preserves the accepted pub and scarcity after $origin attempts fail at count $stopCount", ({ origin, stopCount, keepingCount }) => {
    const matchingDraft = palPlanDraftFor(raw({ origin }), ASK)!;
    const accepted: PlanGenerationAnchorInput = { ...held, venueId: DRAFT.stopIds[0]! };
    const scarcity = "We kept The London and South Western. We could not build the route you asked for. Change the details or add pubs.";
    const answer = { outcome: "anchor-only", stops: [{ venueId: accepted.venueId }] };
    const attempts = palDraftAttempts(matchingDraft, accepted, stopCount);
    expect(attempts).toHaveLength(keepingCount + 1);
    for (const attempt of attempts.slice(0, -1)) {
      expect(palDraftAttemptKept(attempt, matchingDraft, true, answer)).toBe(false);
    }
    const fallback = attempts.at(-1)!;
    expect(palDraftAttemptKept(fallback, matchingDraft, true, answer)).toBe(true);
    expect(fallback.keeps).toBe("held");
    const body = buildPlanGenerationIntakeBody(createPlanIntakeDraft(), ASK, null, fallback.context, fallback.anchor);
    expect(body.anchor).toEqual(accepted);
    const shown = palDraftRouteLines(matchingDraft, fallback.keeps, [DRAFT.stopNames[0]!], {
      conciergeNote: scarcity,
      routeStatus: scarcity,
    });
    for (const line of [shown.conciergeNote, shown.routeStatus]) {
      expect(line).toContain(scarcity);
      expect(line).not.toContain("Plan built one from your ask");
    }
  });
});

describe("handPickedAttempt: a pub the drinker added by hand", () => {
  const held = { venueId: "venue-held", source: "near" as const, acceptedArea: null, startsAt: null };
  const added = { stopIds: ["venue-held", "venue-b", "venue-event"], addedVenueId: "venue-event", source: "tonight" as const,
    firstAnchor: held, countFollowsCards: false };
  const fixed = (anchor: object, venueIds: string[]) => ({ keeps: "held", anchor: { ...anchor, venueIds }, context: { stopCount: venueIds.length } });

  it("keeps every current stop, in the drinker's order, behind the first stop's own anchor", () => {
    expect(handPickedAttempt(added, 3)).toEqual(fixed(held, added.stopIds));
    const routed = stopOneAnchor(null, { venueId: "venue-held", source: "map-search" }, "venue-held");
    expect(handPickedAttempt({ ...added, firstAnchor: routed }, 3))
      .toEqual(fixed({ venueId: "venue-held", source: "map-search", acceptedArea: null, startsAt: null }, added.stopIds));
  });

  it("moves the added pub first, and says so, only when Stop 1 has no source of its own", () => {
    expect(handPickedAttempt({ ...added, firstAnchor: null }, 3))
      .toEqual(fixed({ venueId: "venue-event", source: "tonight", acceptedArea: null, startsAt: null }, ["venue-event", "venue-held", "venue-b"]));
    const stops = [{ venueId: "venue-held", venueName: "The Held" }, { venueId: "venue-event", venueName: "The Event Arms" }];
    expect(handPickedRouteNote("venue-event", stops, ["venue-event", "venue-held"])).toBe("The Event Arms now starts the route.");
  });
});

describe("palDraftAttemptsStopAt: only a refusal hands over to the next attempt", () => {
  // A rate limit or a server fault says nothing about the drafted pubs. It is
  // shown as the error it is, and it does not spend two more requests.
  it("stops on a timeout, a rate limit or a server fault", () => {
    for (const status of [408, 429, 500, 502, 503, 504]) expect(palDraftAttemptsStopAt(status)).toBe(true);
  });
});

describe("palDraftAttemptKept: a keeping attempt counts only when it kept its promise", () => {
  const draft = palPlanDraftFor(raw(), ASK)!;
  const [all,] = palDraftAttempts(draft, null) as [never, never, never];
  const route = (ids: string[], outcome = "route") => ({ outcome, stops: ids.map((venueId) => ({ venueId })) });

  it("keeps all only when every drafted pub is in the route and nothing else", () => {
    expect(palDraftAttemptKept(all, draft, true, route(["venue-1fz0jhj", "venue-a", "venue-1ros0mx"]))).toBe(true);
    expect(palDraftAttemptKept(all, draft, true, route(["venue-1fz0jhj", "venue-a", "other"]))).toBe(false);
    expect(palDraftAttemptKept(all, draft, true, route(["venue-1fz0jhj"], "anchor-only"))).toBe(false);
    expect(palDraftAttemptKept(all, draft, true, { outcome: "anchor-conflict", stops: [] })).toBe(false);
    expect(palDraftAttemptKept(all, draft, false, null)).toBe(false);
  });
});
