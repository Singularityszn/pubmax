import { describe, expect, it } from "vitest";

import {
  composerCreatePayload,
  composerRouteMutation,
  isMatchingAnchorOnlyPlan,
  isGroundedGeneratedRoute,
  parsePlanRouteDraft,
  planLockValidationError,
  routeStopsFromGenerated,
  selectedDrinkPriceDescription,
} from "@/components/plan/PlanComposer";
import { swapDraftStop } from "@/lib/planStopSwap";
import { nightAreaSelectorGroups } from "@/lib/nightAreaPicker";
import type { NightContext } from "@/lib/nightPlanning";
import {
  readPlanDraftEnvelope,
  writePlanDraftEnvelope,
} from "@/lib/planDraft";
import {
  releaseAcceptedPlanContext,
  resolveComposerHydration,
} from "@/lib/planComposerHandoff";
import { createPlanningIntent, readPlanningIntent } from "@/lib/planningIntent";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";

describe("PlanComposer accepted city authority", () => {
  it("sends the accepted city when creating the Plan", () => {
    expect(composerCreatePayload({
      title: "Manchester night",
      creatorName: "Karan",
      startTime: "2026-07-24T20:00:00.000Z",
      cityId: "manchester",
      stops: [{ venueId: "manchester-pub", venueName: "The Manchester Pub" }],
      groundingProof: "signed-proof",
      planAnchor: { venueId: "manchester-pub", source: "near", outcome: "anchor-only" },
      context: {
        nightArea: "piccadilly-soho", daypart: "evening", partyType: "friends", groupSize: null,
        stopCount: 3, budget: "value", budgetLimitPence: null, zeroProof: false,
        wetherspoonsPreferred: false, atmosphere: [], foodNeeds: [], accessibility: [], transportConstraints: [],
      },
    })).toMatchObject({
      cityId: "manchester",
      stops: [{ venueId: "manchester-pub", venueName: "The Manchester Pub" }],
      anchor: { venueId: "manchester-pub", source: "near", outcome: "anchor-only" },
      context: expect.objectContaining({ nightArea: "piccadilly-soho" }),
    });
  });
});

describe("PlanComposer selected drink price submission", () => {
  const wine = { category: "wine" as const, pence: 550, serving: null, source: "community" as const, reportedAt: "2026-09-25T12:00:00.000Z" };
  const context = { drinkCategory: "wine", zeroProof: false } as NightContext;

  it("sends the selected venue's bounded evidence with matching wine context", () => {
    const payload = composerCreatePayload({
      title: "Wine night", creatorName: "Ada", startTime: "2026-09-30T19:00:00.000Z",
      stops: [{ venueId: "a", venueName: "A", selectedDrinkPriceEvidence: { ...wine, contributor: "private" } }],
      context,
    });
    expect(payload.stops).toEqual([{ venueId: "a", venueName: "A", selectedDrinkPriceEvidence: wine }]);
  });

  it("omits selected evidence after a category change or zero-proof choice", () => {
    const stop = { venueId: "a", venueName: "A", selectedDrinkPriceEvidence: wine };
    const create = (nextContext: NightContext) => composerCreatePayload({
      title: "Night", creatorName: "Ada", startTime: "2026-09-30T19:00:00.000Z",
      stops: [stop], context: nextContext,
    });
    expect(create({ ...context, drinkCategory: "cocktail" }).stops).toEqual([{ venueId: "a", venueName: "A" }]);
    expect(create({ ...context, zeroProof: true }).stops).toEqual([{ venueId: "a", venueName: "A" }]);
  });
});

describe("PlanComposer route mutation authority", () => {
  const current = [
    { key: 1, venueId: "accepted", venueName: "Accepted", alternatives: [] },
    { key: 2, venueId: "second", venueName: "Second", alternatives: [] },
    { key: 3, venueId: "third", venueName: "Third", alternatives: [] },
  ];
  const authority = {
    groundingProof: "signed-proof",
    createOperationKey: "operation-key",
    planAnchor: { venueId: "accepted", source: "near", outcome: "route" } as const,
    routeStale: false,
  };

  it.each([
    ["edits Stop 2", current.map((stop, index) => index === 1 ? { ...stop, venueId: "replacement", venueName: "Replacement" } : stop)],
    ["removes Stop 3", current.slice(0, 2)],
    ["adds a Stop", [...current, { key: 4, venueId: "fourth", venueName: "Fourth", alternatives: [] }]],
  ])("invalidates exact-route proof when it %s", (_label, nextStops) => {
    expect(composerRouteMutation({
      currentStops: current,
      nextStops,
      heldVenueId: "accepted",
      ...authority,
    })).toMatchObject({
      accepted: true,
      stops: nextStops,
      groundingProof: null,
      createOperationKey: null,
      planAnchor: authority.planAnchor,
      routeStale: true,
    });
  });

  describe("a swap to an alternative the generator offered", () => {
    const unanchored = { ...authority, planAnchor: null };
    const swapped = current.map((stop, index) => index === 1 ? { ...stop, venueId: "alternative", venueName: "Alternative" } : stop);

    it("still asks for a refresh on an anchored route, whose proof binds the exact stops", () => {
      expect(composerRouteMutation({
        currentStops: current,
        nextStops: swapped,
        heldVenueId: "accepted",
        ...authority,
        swapToAlternative: true,
      })).toMatchObject({ groundingProof: null, createOperationKey: null, routeStale: true });
    });

    it("never keeps a stale route fresh", () => {
      expect(composerRouteMutation({
        currentStops: current,
        nextStops: swapped,
        ...unanchored,
        routeStale: true,
        swapToAlternative: true,
      })).toMatchObject({ routeStale: true });
    });
  });
});

describe("PlanComposer Night Area coverage states", () => {
  const groups = nightAreaSelectorGroups(new Date("2026-07-13T12:00:00.000Z"));

  it("does not present unreviewed areas as route-ready", () => {
    const ready = groups.find((group) => group.label === "Ready to plan");

    expect(ready).toMatchObject({ disabled: false });
    expect(ready?.areas).toEqual([]);
  });
});

describe("PlanComposer route preview seam", () => {
  it("blocks an anchor-only DRAFT unless its own anchor names Stop 1", () => {
    const generatedOneStop = {
      title: "Thursday meetup",
      creatorName: "Karan",
      startTime: "2026-07-20T18:00",
      completeStopCount: 1,
      visibleStopCount: 1,
      groundingProof: "signed-proof",
      singleStopVenueId: "venue-a",
    };

    // An anchor-only draft standing over some other pub is still refused: the
    // proof was minted for the pub that was accepted, and no other.
    expect(planLockValidationError({
      ...generatedOneStop,
      planAnchor: { venueId: "venue-b", source: "near", outcome: "anchor-only" as const },
    })).toEqual({
      message: "Sort this pub again before locking it in.",
      focus: null,
    });
    expect(planLockValidationError({
      ...generatedOneStop,
      planAnchor: { venueId: "venue-a", source: "near", outcome: "anchor-only" as const },
    })).toBeNull();

    // One Stop is an ordinary requested size now (lib/planStopCount.ts), so a
    // deliberate one-pub meetup locks: unanchored through describe-first, and
    // anchored off a venue sheet as a one-Stop ROUTE outcome.
    expect(planLockValidationError(generatedOneStop)).toBeNull();
    expect(planLockValidationError({
      ...generatedOneStop,
      planAnchor: { venueId: "venue-a", source: "near", outcome: "route" as const },
    })).toBeNull();

    expect(isMatchingAnchorOnlyPlan({
      groundingProof: "signed-proof",
      completeStopCount: 1,
      singleStopVenueId: "venue-a",
      planAnchor: { venueId: "venue-a", source: "near", outcome: "anchor-only" },
    })).toBe(true);
  });

  it("uses the generator's explicit grounding assertion instead of route revision metadata", () => {
    const stops = routeStopsFromGenerated([
      { venueId: "a", venueName: "A" },
      { venueId: "b", venueName: "B" },
      { venueId: "c", venueName: "C" },
    ]);

    expect(isGroundedGeneratedRoute({ grounded: true, groundingProof: "signed-proof" }, stops)).toBe(true);
    expect(isGroundedGeneratedRoute({
      grounded: true,
      groundingProof: "signed-proof",
      anchored: true,
      anchorVenueId: "a",
      anchorSource: "near",
      outcome: "anchor-only",
    }, stops.slice(0, 1))).toBe(true);
    expect(isGroundedGeneratedRoute({ routeRevision: 7 }, stops)).toBe(false);
    // Two Stops is an ordinary grounded route now (lib/planStopCount.ts).
    expect(isGroundedGeneratedRoute({ grounded: true, groundingProof: "signed-proof" }, stops.slice(0, 2))).toBe(true);
    // A length outside the table still is not one, proof or no proof.
    expect(isGroundedGeneratedRoute({ grounded: true, groundingProof: "signed-proof" }, [])).toBe(false);
  });

  it("shows reported wine prices with unknown serving and keeps prices tied to swapped venues", () => {
    const wine = { category: "wine", pence: 550, serving: null, source: "community", reportedAt: "2026-09-25T12:00:00.000Z" };
    const cocktail = { category: "cocktail", pence: 850, serving: null, source: "community", reportedAt: "2026-09-26T12:00:00.000Z" };
    const [stop] = routeStopsFromGenerated([{
      venueId: "a", venueName: "A", reason: "Wine price reported at A", selectedDrinkPriceEvidence: wine,
      alternatives: [{ venueId: "b", venueName: "B", selectedDrinkPriceEvidence: cocktail }],
    }]);

    expect(selectedDrinkPriceDescription(stop?.selectedDrinkPriceEvidence)).toBe("Wine £5.50. Reported 25 September 2026.");
    const swapped = swapDraftStop(stop!);
    expect(selectedDrinkPriceDescription(swapped.selectedDrinkPriceEvidence)).toBe("Cocktails £8.50. Reported 26 September 2026.");
    expect(swapped.reason).not.toContain("Wine price reported at A");
    expect(swapped.alternatives).toContainEqual({
      venueId: "a", venueName: "A", selectedDrinkPriceEvidence: wine,
    });
    expect(selectedDrinkPriceDescription(routeStopsFromGenerated([{ venueId: "c", venueName: "C", selectedDrinkPriceEvidence: null }])[0]?.selectedDrinkPriceEvidence)).toBeNull();
    // The report date is the London calendar day, not the UTC one (LIB-D8): a
    // report at 23:30Z on a BST night was made after midnight in London.
    expect(selectedDrinkPriceDescription({ category: "wine", pence: 550, serving: null, source: "community", reportedAt: "2026-09-25T23:30:00.000Z" }))
      .toBe("Wine £5.50. Reported 26 September 2026.");
  });

  it("carries the generator's price for the alternative, and keeps the old one for a swap back", () => {
    const source = { label: "Pub menu", url: "https://example.com/menu", observedAt: "2026-10-02" };
    const [stop] = routeStopsFromGenerated([{
      venueId: "a", venueName: "A", estimatedPintPricePence: 449,
      priceEvidence: { pence: 449, source, confidenceState: "fresh" },
      alternatives: [{ venueId: "b", venueName: "B", estimatedPintPricePence: 395 }],
    }]);
    expect(stop?.alternatives[0]).toMatchObject({ venueId: "b", estimatedPintPricePence: 395, priceKind: "estimated" });

    const swapped = swapDraftStop(stop!);
    expect(swapped).toMatchObject({ venueId: "b", estimatedPintPricePence: 395, priceKind: "estimated" });
    expect(swapped.pintPriceEvidence).toBeUndefined();
    expect(swapped.alternatives).toContainEqual({
      venueId: "a", venueName: "A", estimatedPintPricePence: 449, priceKind: "listed",
      pintPriceEvidence: { venueId: "a", pence: 449, serving: "pint", source },
    });
    expect(swapDraftStop(swapped)).toMatchObject({ venueId: "a", estimatedPintPricePence: 449, priceKind: "listed" });
  });

  it("leaves a swapped stop unpriced when the generator gave its alternative no price", () => {
    const swapped = swapDraftStop({
      key: 1, venueId: "a", venueName: "A", estimatedPintPricePence: 449, priceKind: "listed",
      alternatives: [{ venueId: "b", venueName: "B" }],
    });
    expect(swapped.estimatedPintPricePence).toBeUndefined();
  });
});

describe("what the composer holds as Stop 1", () => {
  const NOW = Date.parse("2026-07-24T12:00:00.000Z");

  function memoryStorage(): Storage {
    const values = new Map<string, string>();
    return {
      get length() { return values.size; },
      clear: () => values.clear(),
      getItem: (key) => values.get(key) ?? null,
      key: (index) => [...values.keys()][index] ?? null,
      removeItem: (key) => { values.delete(key); },
      setItem: (key, value) => { values.set(key, String(value)); },
    };
  }

  const stops = [
    { key: 1, venueId: "venue-first", venueName: "First Arms", alternatives: [] },
    { key: 2, venueId: "venue-second", venueName: "Second Arms", alternatives: [] },
  ];
  const authority = {
    groundingProof: null,
    createOperationKey: null,
    planAnchor: null,
    routeStale: false,
  };

  function describeFirstDraft(storage: Storage) {
    writePlanDraftEnvelope({
      title: "Tonight, sorted",
      creatorName: "K",
      startTime: "2026-07-24T18:00:00.000Z",
      conciergeQuery: "Quiet pints in Soho",
      stops: stops.map(({ key, venueId, venueName }) => ({ key, venueId, venueName })),
    }, "manual", storage, NOW);
    return readPlanDraftEnvelope(storage, NOW);
  }

  function removeStop1(heldVenueId: string | null) {
    return composerRouteMutation({
      currentStops: stops,
      nextStops: stops.slice(1),
      heldVenueId,
      ...authority,
    });
  }

  it("lets a recovered describe-first draft edit its own Stop 1", () => {
    // The regression this pins: a Plan the person merely routed came back with
    // Stop 1 locked, refusing every swap, remove and rename with a sentence
    // about an acceptance that never happened.
    const planDraftStorage = memoryStorage();
    const hydration = resolveComposerHydration({
      planDraft: describeFirstDraft(planDraftStorage),
      routeDraft: null,
      intakeDraft: null,
      planningIntent: null,
      rememberedArea: null,
    });

    expect(hydration.heldVenueId).toBeNull();
    expect(removeStop1(hydration.heldVenueId)).toMatchObject({
      accepted: true,
      stops: stops.slice(1),
    });
  });

  it("holds an accepted Stop 1 until the person releases it", () => {
    const intentStorage = memoryStorage();
    const planDraftStorage = memoryStorage();
    const routeDraftStorage = memoryStorage();
    intentStorage.setItem(PLANNING_INTENT_STORAGE_KEY, JSON.stringify(createPlanningIntent({
      source: "near",
      cityId: "london",
      acceptedVenueId: "venue-first",
      acceptedArea: { kind: "night-patch", id: "soho" },
      startsAt: "2026-07-24T20:00:00.000Z",
      displayEvidence: { kind: "directory", observedAt: null },
    }, NOW)));

    function hydrate() {
      return resolveComposerHydration({
        planDraft: readPlanDraftEnvelope(planDraftStorage, NOW),
        routeDraft: null,
        intakeDraft: null,
        planningIntent: readPlanningIntent({ storage: intentStorage, now: NOW }),
        rememberedArea: null,
      });
    }

    const held = hydrate();
    expect(held.heldVenueId).toBe("venue-first");
    expect(held.showAcceptedSummary).toBe(true);
    expect(removeStop1(held.heldVenueId)).toMatchObject({ accepted: false, stops });

    releaseAcceptedPlanContext({
      intent: intentStorage,
      planDraft: planDraftStorage,
      routeDraft: routeDraftStorage,
      now: NOW,
    });

    const released = hydrate();
    expect(released.heldVenueId).toBeNull();
    expect(released.showAcceptedSummary).toBe(false);
    expect(removeStop1(released.heldVenueId)).toMatchObject({
      accepted: true,
      stops: stops.slice(1),
    });
  });

  it("lets Stop 1 go when a recovered route anchor outlives the acceptance", () => {
    // The regression this pins: the route draft carries no acceptance TTL, so a
    // generated anchor came back hours later and locked Stop 1 for somebody
    // whose acceptance had expired - with no panel on screen to explain it and
    // no release control to undo it.
    const recovered = parsePlanRouteDraft(JSON.stringify({
      stops: stops.map(({ key, venueId, venueName }) => ({ key, venueId, venueName, alternatives: [] })),
      nightContext: null,
      routeRevision: 1,
      routeStale: false,
      groundingProof: "signed-proof",
      createOperationKey: "operation-key",
      planAnchor: { venueId: "venue-first", source: "near", outcome: "route" },
    }));
    expect(recovered?.planAnchor?.venueId).toBe("venue-first");

    const lapsed = resolveComposerHydration({
      planDraft: null,
      routeDraft: null,
      intakeDraft: null,
      planningIntent: null,
      rememberedArea: null,
    });
    expect(lapsed.heldVenueId).toBeNull();
    expect(lapsed.showAcceptedSummary).toBe(false);

    const anchored = {
      groundingProof: recovered?.groundingProof ?? null,
      createOperationKey: recovered?.createOperationKey ?? null,
      planAnchor: recovered?.planAnchor ?? null,
      routeStale: false,
    };

    expect(composerRouteMutation({
      currentStops: stops,
      nextStops: stops.slice(1),
      heldVenueId: lapsed.heldVenueId,
      ...anchored,
    })).toMatchObject({ accepted: true, stops: stops.slice(1) });

    const swapped = [{ ...stops[0]!, venueId: "venue-other", venueName: "Other Arms" }, stops[1]!];
    expect(composerRouteMutation({
      currentStops: stops,
      nextStops: swapped,
      heldVenueId: lapsed.heldVenueId,
      ...anchored,
    })).toMatchObject({
      accepted: true,
      stops: swapped,
      // An edited route may not keep the proof it was generated with, so the
      // anchor still does its own job: this route cannot be locked until it is
      // sorted again.
      groundingProof: null,
      createOperationKey: null,
      routeStale: true,
      planAnchor: anchored.planAnchor,
    });
  });
});
