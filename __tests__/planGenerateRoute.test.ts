import { describe, expect, it, vi } from "vitest";

import {
  cappedTestVenues, categoryIndexMock, chargedPaidLane,
  drinkRateInputs, drinkRatePhrases, fetchWalkLegRouteMock,
  generatedVenue, generationIntake, generate, offeredVenueIds, westEndVenues,
  hashIp, installPlanGenerateRouteHooks,
  isLimitedMock, loadConciergeVenuesMock, orsApiKeyMock,
  PLAN_GENERATION_TEST_NOW, planPriceEvidenceForVenues, 
  POST, preparePlanGeneration, prepareWineValueSearch,
  priceEvidenceUsableForCeiling, verifyPlanGroundingProof, walkRouteStoreMock,
} from "./helpers/planGenerateRoute";
import { readBundledJson } from "./helpers/bundledData";
import type { LngLat } from "@/lib/walkRoute";
import { buildPlanGenerationIntakeBody, createPlanIntakeDraft, planIntakeNightContextPatch, skipRemainingPlanIntake } from "@/lib/planIntake";
import { mergeSubmittedNightContext, nightAreaFromPlanQuery, reconcileGeneratedNightContext, syncPlanIntakeAreaFromQuery } from "@/lib/planComposerChipFill";
import { memoryPlanStore } from "@/lib/planStore";
import { planStarterGenerationRequest } from "@/lib/planStarterAdmission.server";

// POST /api/plans/generate: drink rates, pint ceilings, structured limits and
// the end-to-end route contract.
// The mocks, fixtures and hooks are shared in __tests__/helpers/planGenerateRoute.ts.
describe("POST /api/plans/generate", () => {
  installPlanGenerateRouteHooks();

  it("generates in the explicitly selected city", async () => {
    loadConciergeVenuesMock.mockResolvedValueOnce([1, 2, 3].map((n) => generatedVenue(`v${n}`, { lat: 53.48064 + n * 0.001, lng: -2.24131 + n * 0.001 })));
    const { status, body } = await generate({ query: "3 pubs in Manchester", cityId: "manchester", context: { nightArea: "manchester-city-centre", stopCount: 3 } });
    expect(status, JSON.stringify(body)).toBe(200);
    expect(loadConciergeVenuesMock).toHaveBeenCalledWith("manchester");
    expect(body.stops.map((stop: { venueId: string }) => stop.venueId).sort()).toEqual(["v1", "v2", "v3"]);
    loadConciergeVenuesMock.mockResolvedValueOnce([1, 2, 3].map((n) => generatedVenue(`b${n}`, { lat: 52.47951 + n * 0.001, lng: -1.87444 + n * 0.001 })));
    const inferred = await generate({ query: "3 pubs near Vauxhall", cityId: "birmingham" });
    expect(inferred.status, JSON.stringify(inferred.body)).toBe(200);
    expect(loadConciergeVenuesMock).toHaveBeenCalledWith("birmingham");
  });

  it.each([
    { input: { query: "3 pubs near Vauxhall" }, code: "NIGHT_AREA_CITY_MISMATCH", message: "We only know Vauxhall in Birmingham, not London. Pick a London area." },
    { input: { query: "pints by Hyde Park", cityId: "london" }, code: "NIGHT_AREA_CITY_MISMATCH", message: "We only know Hyde Park in Leeds, not London. Pick a London area." },
    { input: { query: "pints in Camden", cityId: "manchester" }, code: "NIGHT_AREA_CITY_MISMATCH", message: "We only know Camden in London, not Manchester. Pick a Manchester area." },
    { input: { query: "pints near Soho", cityId: "liverpool" }, code: "NIGHT_AREA_CITY_MISMATCH", message: "We only know Piccadilly & Soho in London, not Liverpool. Add pubs by name." },
    { input: { query: "drinks after Aston Villa" }, code: "NIGHT_AREA_CITY_MISMATCH", message: "We only know Aston in Birmingham, not London. Pick a London area." },
    { input: { query: "3 pubs" }, code: "NIGHT_AREA_REQUIRED" },
    { input: { query: "3 pubs in Manchester", cityId: "london", context: { nightArea: "manchester-city-centre" } }, code: "NIGHT_AREA_CITY_MISMATCH", message: "We only know Manchester city centre in Manchester, not London. Pick a London area." },
  ])("refuses foreign inferred areas and explicit mismatches: %j", async ({ input, code, message }) => {
    const { status, body } = await generate(input);
    expect(status).toBe(422);
    expect(body.code).toBe(code);
    expect(body.error).toBe(message ?? "Choose an area.");
    expect(loadConciergeVenuesMock).not.toHaveBeenCalled();
  });

  it.each([
    { query: "Cheap pints in Soho for 3" },
    { query: "Cheap pints in Soho for 3", intake: generationIntake({ area: { kind: "night-patch", id: "soho" }, groupSize: 3 }) },
    { query: "Cheap pints in Soho for 3", context: { nightArea: "piccadilly-soho", areaFocus: "piccadilly" } },
    { context: { nightArea: "piccadilly-soho", areaFocus: "soho" }, intake: generationIntake({ area: { kind: "night-patch", id: "soho" }, groupSize: 3 }) },
  ])("keeps a Soho request's stops, alternatives and extra stops in Soho: %j", async (input) => {
    const { soho, hercules, threeCrowns } = await westEndVenues();
    loadConciergeVenuesMock.mockResolvedValueOnce([...soho, hercules, threeCrowns]);
    const { status, body } = await generate(input);
    expect(status, JSON.stringify(body)).toBe(200);
    expect(body.inferredContext).toMatchObject({ nightArea: "piccadilly-soho", areaFocus: "soho" });
    expect(body.stops).toHaveLength(3);
    for (const id of offeredVenueIds(body)) expect(soho.map(({ id }) => id)).toContain(id);

    loadConciergeVenuesMock.mockResolvedValueOnce([...soho.slice(0, 2), hercules, threeCrowns]);
    const shortfall = await generate(input);
    // The honest shortfall names Soho and never pads from the rest of the area.
    expect(shortfall.status).toBe(422);
    expect(["GROUNDED_VENUES_INSUFFICIENT", "GROUNDED_CONSTRAINTS_UNSATISFIED"]).toContain(shortfall.body.code);
    expect(shortfall.body.details.availableVenueCount).toBe(2);
    expect(JSON.stringify(shortfall.body)).toContain("Soho");
    expect(JSON.stringify(shortfall.body)).not.toContain("Piccadilly");
  });

  it.each([
    { query: "", focus: "soho", wholeArea: false },
    { query: "Cheap pints in Soho for 3", focus: "soho", wholeArea: false },
    { query: "Cheap pints in Piccadilly for 3", focus: "piccadilly", wholeArea: false },
    { query: "", focus: undefined, wholeArea: true },
    { query: "Cheap pints for 3", focus: undefined, wholeArea: true },
    { query: "Cheap pints in Soho for 3", focus: "soho", wholeArea: true },
    { query: "Cheap pints in Piccadilly for 3", focus: "piccadilly", wholeArea: true },
    { query: "Cheap pints in Piccadilly and Soho for 3", focus: undefined, wholeArea: true },
  ])("keeps the selected Plan geography through lock and regeneration for $query (whole area: $wholeArea)", async ({ query, focus, wholeArea }) => {
    const { planSummaryGenerationBody } = await import("@/components/plan/PlanSummary");
    const { composerCreatePayload } = await import("@/components/plan/PlanComposer");
    const { slidingDoorsGenerationBody } = await import("@/lib/slidingDoorsClient");
    const { soho, hercules, threeCrowns } = await westEndVenues();
    const allowed = focus === "soho" ? soho : [...soho.slice(0, 2), threeCrowns];
    const candidates = focus === undefined ? allowed : [...allowed, hercules, ...(focus === "soho" ? [threeCrowns] : [])];
    const draft = skipRemainingPlanIntake(wholeArea
      ? syncPlanIntakeAreaFromQuery(createPlanIntakeDraft({ kind: "patch", id: "camden" }), "Piccadilly & Soho")
      : createPlanIntakeDraft({ kind: "patch", id: "soho" }));
    const submitted = mergeSubmittedNightContext(
      { nightArea: "piccadilly-soho", areaFocus: wholeArea ? null : "soho" },
      planIntakeNightContextPatch(draft),
      nightAreaFromPlanQuery(query),
    );
    expect(submitted.areaFocus).toBe(wholeArea ? null : "soho");
    const input = buildPlanGenerationIntakeBody(draft, query, null, submitted);
    expect(input.context).toMatchObject({ nightArea: "piccadilly-soho", areaFocus: wholeArea ? null : "soho" });
    loadConciergeVenuesMock.mockResolvedValueOnce(candidates);
    const generated = await generate(input);
    expect(generated.status, JSON.stringify(generated.body)).toBe(200);
    expect(generated.body.inferredContext.areaFocus).toBe(focus);
    for (const id of offeredVenueIds(generated.body)) expect(allowed.map(({ id }) => id)).toContain(id);
    if (focus !== "soho") expect(generated.body.stops.map((stop: { venueId: string }) => stop.venueId)).toContain(threeCrowns.id);
    const context = reconcileGeneratedNightContext(generated.body.inferredContext, submitted, generated.body.stops.length);
    const created = await memoryPlanStore.create(composerCreatePayload({
      title: "West End night",
      creatorName: "Karan",
      startTime: "2026-11-11T19:00:00.000Z",
      stops: generated.body.stops,
      context,
    }));
    if (!created.ok) throw new Error(created.error);
    const locked = await memoryPlanStore.get(created.plan.plan.id);
    if (!locked) throw new Error("Locked Plan was not stored");
    expect(locked.context?.areaFocus).toBe(focus);

    for (const body of [
      planSummaryGenerationBody(locked),
      slidingDoorsGenerationBody(locked, "shorter-walk"),
      slidingDoorsGenerationBody(locked, "plot-twist"),
    ]) {
      loadConciergeVenuesMock.mockResolvedValueOnce(candidates);
      const regenerated = await generate(body);
      expect(regenerated.status, JSON.stringify(regenerated.body)).toBe(200);
      expect(regenerated.body.inferredContext.areaFocus).toBe(focus);
      for (const id of offeredVenueIds(regenerated.body)) expect(allowed.map(({ id }) => id)).toContain(id);
    }
  });

  it.each(drinkRatePhrases(5).flatMap(drinkRateInputs))(
    "enforces every accepted drink price through preparation and selection: %j", async ({ total, ...input }) => {
      const now = PLAN_GENERATION_TEST_NOW;
      const clock = vi.spyOn(Date, "now").mockReturnValue(now);
      try {
        const actual = await vi.importActual<typeof import("@/lib/concierge/venues.server")>("@/lib/concierge/venues.server");
        const venues = await actual.loadConciergeVenues("london");
        loadConciergeVenuesMock.mockResolvedValueOnce(venues);
        const result = await preparePlanGeneration(new Request("http://localhost/api/plans/generate", {
          method: "POST", body: JSON.stringify(input),
        }), now);
        if (!("prepared" in result)) throw new Error(JSON.stringify(await result.response.json()));
        expect(result.prepared.context.budgetLimitPence).toBe(total);
        const evidence = await planPriceEvidenceForVenues(venues, now);
        expect(result.prepared.candidates.length).toBeGreaterThan(3);
        for (const { venue } of result.prepared.candidates) {
          expect(priceEvidenceUsableForCeiling(evidence.get(venue.id)!)).toBe(true);
          expect(evidence.get(venue.id)!.pence).toBeLessThanOrEqual(500);
          expect(venue.cheapestPrice).toBe(evidence.get(venue.id)!.pence! / 100);
        }
        loadConciergeVenuesMock.mockResolvedValueOnce(venues);
        const response = await POST(new Request("http://localhost/api/plans/generate", {
          method: "POST", body: JSON.stringify(input),
        }));
        const body = await response.json();
        expect(response.status, JSON.stringify(body)).toBe(200);
        expect(body.inferredContext.budgetLimitPence).toBe(total);
        expect(body.stops).toHaveLength(3);
        const stops = body.stops.flatMap((stop: { venueId: string; alternatives: Array<{ venueId: string }> }) => [stop, ...stop.alternatives]);
        expect(stops.length).toBeGreaterThan(3);
        for (const stop of stops) {
          const price = evidence.get(stop.venueId)!;
          expect(priceEvidenceUsableForCeiling(price)).toBe(true);
          expect(price.pence).toBeLessThanOrEqual(500);
          expect(stop.estimatedPintPricePence).toBe(price.pence);
          if (total !== null) expect(stop.priceEvidence).toEqual(price);
        }
        if (total !== null) {
          expect(body.budgetSummary).toMatchObject({ limitPence: total, withinLimit: true });
          for (const [index, stop] of body.stops.entries()) {
            for (const alternative of stop.alternatives) {
              const route = body.stops.map((selected: { venueId: string }, position: number) => position === index ? alternative : selected);
              expect(route.reduce((sum: number, selected: { venueId: string }) => sum + evidence.get(selected.venueId)!.pence!, 0)).toBeLessThanOrEqual(total);
            }
          }
        }
      } finally {
        clock.mockRestore();
      }
    },
  );

  it.each(drinkRatePhrases(1).flatMap(drinkRateInputs))(
    "refuses impossible drink prices through selection: %j", async ({ total, ...input }) => {
      const now = PLAN_GENERATION_TEST_NOW;
      const clock = vi.spyOn(Date, "now").mockReturnValue(now);
      try {
        loadConciergeVenuesMock.mockResolvedValueOnce(await cappedTestVenues());
        const response = await POST(new Request("http://localhost/api/plans/generate", {
          method: "POST", body: JSON.stringify(input),
        }));
        expect(response.status).toBe(422);
        expect(await response.json()).toMatchObject({ code: total === null ? "GROUNDED_VENUES_INSUFFICIENT" : "GROUNDED_CONSTRAINTS_UNSATISFIED" });
      } finally {
        clock.mockRestore();
      }
    },
  );

  it.each([
    "bottles under£5", "£5 for a bottle", "cocktails under£5", "£5 per cocktail",
    "half pints under£5", "£5 per half-pint", "bottled beers under£5", "£5 for two beers",
    "two pints under£5", "£5 per can", "cans under£5", "£5 per glass",
    "bottles of beer under£5", "beer bottles under£5", "£5 for a beer bottle",
    "£5 for a bottle of beer", "glasses under£5", "shots under£5", "£5 for a shot",
  ].flatMap((phrase) => [
    { query: `3 pubs in Clapham, ${phrase}` },
    { query: "3 pubs in Clapham", context: { foodNeeds: ["pizza", phrase] } },
  ]))("explicitly refuses unsupported drink servings: %j", async (input) => {
    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST", body: JSON.stringify(input),
    }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "DRINK_PRICE_CONSTRAINTS_UNSUPPORTED" });
    expect(chargedPaidLane()).toBe(false);
  });

  it.each([
    { drinkCategory: "wine" }, { drinkCategory: "cocktail" }, { zeroProof: true },
  ])("does not substitute pint prices for a selected drink rate: %j", async (context) => {
    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST", body: JSON.stringify({ query: "3 pubs in Clapham, drinks under£5", context }),
    }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "DRINK_PRICE_CONSTRAINTS_UNSUPPORTED" });
  });

  it("uses canonical amounts rather than slim prices for a pint ceiling", async () => {
    loadConciergeVenuesMock.mockResolvedValueOnce([
      ...(await cappedTestVenues()).map((venue) => ({ ...venue, cheapestPrice: 0.01 })),
      generatedVenue("missing-canonical", { cheapestPrice: 0.01 }),
    ]);
    const result = await preparePlanGeneration(new Request("http://localhost/api/plans/generate", {
      method: "POST", body: JSON.stringify({ query: "3 pubs in Clapham, pints under £5" }),
    }), PLAN_GENERATION_TEST_NOW);
    if (!("prepared" in result)) throw new Error("Expected canonical price filtering");
    expect(result.prepared.candidates.map(({ venue }) => venue.name).sort()).toEqual(["Effra Social", "Feeley's", "The Beehive"]);
    expect(result.prepared.candidates.map(({ venue }) => venue.cheapestPrice).sort()).toEqual([2.19, 4.2, 4.7]);
  });

  it("returns an explained three-stop suggestion without creating a Plan", async () => {
    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      body: JSON.stringify({ query: "Four of us after work in Clapham, cheap and lively" }),
    }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.grounded).toBe(true);
    expect(body.inferredContext).toMatchObject({ nightArea: "clapham", daypart: "after_work", groupSize: 4 });
    expect(body.stops).toHaveLength(3);
    expect(verifyPlanGroundingProof(
      body.groundingProof,
      body.stops.map((stop: { venueId: string }) => stop.venueId),
      body.operationKey,
    )).toBe(true);
    expect(body.stops[0]).toMatchObject({
      venueId: expect.any(String),
      venueName: expect.any(String),
      reason: expect.any(String),
      provenance: expect.arrayContaining([expect.objectContaining({ kind: "venue_dataset" })]),
      alternatives: expect.arrayContaining([expect.objectContaining({
        venueId: expect.any(String),
        distanceKm: expect.any(Number),
        provenance: expect.any(Array),
      })]),
    });
    expect(body.routeTotals).toMatchObject({
      stopCount: 3,
      straightLineWalkingKm: expect.any(Number),
      estimatedWalkingMinutes: expect.any(Number),
      distanceBasis: "straight-line",
    });
    expect(body.stops.map((stop: { walkingMinutesFromPrevious: number | null }) => stop.walkingMinutesFromPrevious))
      .toEqual([null, expect.any(Number), expect.any(Number)]);
    expect(fetchWalkLegRouteMock).not.toHaveBeenCalled();
    expect(body.endingRecommendations).toEqual([
      expect.objectContaining({ kind: "food", requiresConfirmation: true }),
      expect.objectContaining({ kind: "get_home", requiresConfirmation: true }),
      expect.objectContaining({ kind: "keep_going", requiresConfirmation: true }),
    ]);
    expect(body.endingRecommendations[2].options).toContainEqual(expect.objectContaining({
      priceImpactPence: expect.any(Number),
      detail: expect.stringMatching(/(?:^| · )£\d+\.\d{2} for one pint(?: · |$)/),
    }));
    expect(body.contextEffects).toEqual(expect.arrayContaining(["budget", "daypart", "groupSize", "atmosphere"]));
    expect(body.contextEffects).not.toContain("drinkCategory");
    expect(body.missingContextEvidence).toEqual([]);
    expect(body.planningConfidence.missingEvidence).toContain("opening_hours");
    expect(body.planningConfidence.warnings).toEqual([expect.stringContaining("opening times")]);
    expect(body.explanations).toEqual(expect.arrayContaining([expect.objectContaining({ field: "nightArea" })]));
    expect(body).not.toHaveProperty("planId");
  });

  it("joins trusted wine prices into value ranking without using pint prices", async () => {
    // The dataset stamp is 13:00 London, so the distance weight is two and
    // the cheaper corroborated wine leads.
    const result = await prepareWineValueSearch(PLAN_GENERATION_TEST_NOW);

    expect("prepared" in result).toBe(true);
    if (!("prepared" in result)) return;
    expect(result.prepared.context.daypart).toBe("daytime");
    expect(categoryIndexMock).toHaveBeenCalledWith(expect.arrayContaining(["wine"]), PLAN_GENERATION_TEST_NOW);
    expect(result.prepared.candidates.map((candidate) => candidate.venue.id)).toEqual(["v2", "v1", "v3"]);
    expect(result.prepared.candidates[0]?.reasons).toContain("corroborated community wine price £7.00");
    expect(result.prepared.candidates[0]?.reasons.join(" ")).not.toMatch(/pints from/i);
    expect(result.prepared.candidates[2]?.reasons.join(" ")).not.toMatch(/pints|£/i);
  });

  it("carries trusted wine price evidence to selected stops and alternatives without inventing a serving", async () => {
    loadConciergeVenuesMock.mockResolvedValueOnce([
      generatedVenue("v1", { cheapestPrice: 4 }),
      generatedVenue("v2", { cheapestPrice: 6 }),
      generatedVenue("v3", { cheapestPrice: 3 }),
      generatedVenue("v4", { cheapestPrice: 5 }),
    ]);
    const now = Date.now();
    categoryIndexMock.mockResolvedValueOnce({
      prices: [
        { venueId: "v1", drinkCategory: "wine", priceGbp: 9, submittedAt: now, source: "community", corroborations: 2 },
        { venueId: "v2", drinkCategory: "wine", priceGbp: 7, submittedAt: now, source: "community", corroborations: 2 },
        { venueId: "v3", drinkCategory: "wine", priceGbp: 5, submittedAt: now, source: "community", corroborations: 1 },
      ],
      truncated: false,
      degraded: false,
    });

    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      body: JSON.stringify({ query: "cheap wine in Clapham for 2" }),
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.contextEffects).toContain("drinkCategory");
    const pricedStop = body.stops.find((stop: { venueId: string }) => stop.venueId === "v2");
    expect(pricedStop).toMatchObject({
      estimatedPintPricePence: null,
      priceEvidence: null,
      selectedDrinkPriceEvidence: {
        category: "wine",
        pence: 700,
        serving: null,
        source: "community",
        reportedAt: new Date(now).toISOString(),
      },
    });
    const untrusted = body.stops.find((stop: { venueId: string }) => stop.venueId === "v3");
    expect(untrusted).toBeDefined();
    expect(untrusted?.selectedDrinkPriceEvidence ?? null).toBeNull();
    const unpricedAlternative = body.stops.flatMap((stop: { alternatives: Array<{ venueId: string }> }) => stop.alternatives)
      .find((stop: { venueId: string }) => stop.venueId === "v4");
    expect(unpricedAlternative).toBeDefined();
    expect(unpricedAlternative?.selectedDrinkPriceEvidence ?? null).toBeNull();
  });

  it.each([
    ["cheap wine in Clapham for 2", "wine"],
    ["cheap cocktails in Clapham for 2", "cocktail"],
    ["cheap whisky in Clapham for 2", "whisky"],
    ["cheap alcohol-free drinks in Clapham for 2", null],
  ])("keeps pint prices out of generated %s response", async (query, drinkCategory) => {
    categoryIndexMock.mockResolvedValueOnce({ prices: [], truncated: false, degraded: false });
    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      body: JSON.stringify({ query }),
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.inferredContext.drinkCategory ?? null).toBe(drinkCategory);
    expect(body.stops).toHaveLength(3);
    expect(body.stops.every((stop: { estimatedPintPricePence: number | null; priceEvidence: unknown }) =>
      stop.estimatedPintPricePence === null && stop.priceEvidence === null)).toBe(true);
    expect(body.budgetSummary).toMatchObject({
      estimatedPerPersonPence: null,
      withinLimit: null,
      basis: "selected-drink-price-unavailable",
    });
    const extensions = body.endingRecommendations.find((ending: { kind: string }) => ending.kind === "keep_going")?.options;
    expect(extensions.length).toBeGreaterThan(0);
    expect(extensions.every((option: { detail: string; priceImpactPence: number | null }) =>
      option.priceImpactPence === null && option.detail.includes("drink price unavailable for this extension") && !option.detail.includes("pint"))).toBe(true);
    expect(body.missingContextEvidence).toContain("price_evidence");
  });

  // DIETARY WORDS DEGRADE, MEAL PRICES REFUSE (launch review, 30 Oct 2026). A
  // dietary word used to refuse the whole plan. Now it plans, prefers pubs that
  // publish a menu link, and says in one line that nobody checked the menu.
  it.each([
    ["vegan pubs in Clapham for 2", "We can't check vegan menus or allergens."],
    ["halal food, 3 pubs in Clapham", "We can't check halal menus or allergens."],
    ["gluten-free, 3 pubs in Clapham", "We can't check gluten-free menus or allergens."],
    ["3 pubs in Clapham, one of us has a nut allergy", "We can't check nut-free menus or allergens."],
    ["3 pubs in Clapham, food allergies in the group", "We can't check menus for allergies."],
  ])("plans %s and warns once that the menu is unchecked", async (query, opening) => {
    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      body: JSON.stringify({ query }),
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    const dietary = body.planningConfidence.warnings.filter((warning: string) => warning.startsWith("We can't check"));
    expect(dietary).toHaveLength(1);
    expect(dietary[0].startsWith(`${opening} `)).toBe(true);
    expect(dietary[0]).toMatch(/(These stops publish a menu link\.|Some of these stops publish a menu link\.|Ask each pub before you order\.)/);
  });

  it.each([
    ["degraded", false, true, "We could not read the wine prices just now, so none are shown yet."],
    ["partial", true, false, "Read from part of the wine prices, so some are still missing."],
  ])("discloses %s wine price index coverage in plan confidence", async (_status, truncated, degraded, warning) => {
    categoryIndexMock.mockResolvedValueOnce({ prices: [], truncated, degraded });
    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      body: JSON.stringify({ query: "cheap wine in Clapham for 2" }),
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.planningConfidence.warnings).toContain(warning);
    expect(body.planningConfidence.level).not.toBe("high");
  });

  // F-13: with a stopCount of 1 or 2 the candidate set can be 1 or 2 ids, and
  // the grounding proof's own floor was still a literal 3, so the mint threw a
  // plain Error the route re-threw as a 500 - the one answer a planner surface
  // cannot word. Both counts now mint like any other plan, and a set the server
  // still cannot prove takes the scarcity 422 beside it.
  it.each([1, 2])("returns a grounded %i-stop route rather than a 500", async (stopCount) => {
    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      body: JSON.stringify({ query: `a ${stopCount} pub crawl in Clapham` }),
    }));
    const body = await response.json();

    expect(response.status).not.toBe(500);
    expect(response.status).toBe(200);
    expect(body.inferredContext.stopCount).toBe(stopCount);
    expect(body.stops).toHaveLength(stopCount);
    expect(verifyPlanGroundingProof(
      body.groundingProof,
      body.stops.map((stop: { venueId: string }) => stop.venueId),
      body.operationKey,
    )).toBe(true);
  });

  it("returns an actionable retry response when trusted proof signing is unavailable", async () => {
    vi.stubEnv("NODE_ENV", "development");
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    delete process.env.PLAN_IDEMPOTENCY_SECRET;
    delete process.env.RATE_LIMIT_SALT;

    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      body: JSON.stringify({ query: "Four of us after work in Clapham, cheap and lively" }),
    }));

    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(await response.json()).toEqual({
      error: "Plan saving is temporarily unavailable. Try again.",
      code: "PLAN_SIGNING_UNAVAILABLE",
      retryable: true,
    });
    expect(isLimitedMock).not.toHaveBeenCalled();
    expect(loadConciergeVenuesMock).not.toHaveBeenCalled();
  });

  it("uses the same privacy-safe per-client bucket for local and durable limiting", async () => {
    // The LEFT-MOST entry is the one a caller always writes, so it names
    // nobody; the right-most entry is what the nearest hop appended
    // (lib/clientIpTrust.ts owns that rule).
    const spoofedIp = "203.0.113.42";
    const trustedIp = "198.51.100.7";
    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      headers: { "x-forwarded-for": `${spoofedIp}, ${trustedIp}` },
      body: JSON.stringify({ query: "A quiet night in Barnes" }),
    }));

    expect(response.status).toBe(200);
    const expectedKey = `plan-generate:${hashIp(trustedIp)}`;
    expect(isLimitedMock.mock.calls[0]).toEqual([expectedKey, expectedKey, 8, 60_000]);
    const recorded = JSON.stringify(isLimitedMock.mock.calls);
    expect(recorded).not.toContain(spoofedIp);
    expect(recorded).not.toContain(trustedIp);
    expect(recorded).not.toContain(hashIp(spoofedIp));
  });

  it("keeps planning for a second address when every paid lane is spent", async () => {
    isLimitedMock.mockImplementation(async (key: string) => key.startsWith("paid-spend:"));

    for (const address of ["203.0.113.10", "198.51.100.20"]) {
      const response = await POST(new Request("http://localhost/api/plans/generate", {
        method: "POST",
        headers: { "x-real-ip": address },
        body: JSON.stringify({ query: "A quiet night in Barnes" }),
      }));
      expect(response.status).toBe(200);
    }
  });

  it("gives the internal starter a separate budget without trusting public headers", async () => {
    isLimitedMock.mockImplementation(async (key: string) => key !== "plan-generate:starter");
    const internal = await preparePlanGeneration(planStarterGenerationRequest(), PLAN_GENERATION_TEST_NOW);
    expect("prepared" in internal).toBe(true);
    const publicRequest = new Request("http://localhost/api/plans/generate", {
      method: "POST",
      headers: { "x-plan-starter": "true" },
      body: JSON.stringify({ query: "Cheap pints in Shoreditch" }),
    });
    const external = await preparePlanGeneration(publicRequest, PLAN_GENERATION_TEST_NOW);
    expect("response" in external ? external.response.status : null).toBe(429);
  });

  it("does not invent weather when the scheduled cache has no active observation", async () => {
    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      body: JSON.stringify({ query: "A beer garden night in Clapham" }),
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.weatherEvidence).toBeNull();
    expect(body.planningConfidence.missingEvidence).toContain("live_weather");
    expect(body.contextEffects).not.toContain("weather");
  });

  it("fits a three-stop Clapham crawl under £10 and suggests a shorter route under £8", async () => {
    const pack = readBundledJson<{ generatedAt: string }>("public/data/venues_slim.json");
    const clock = vi.spyOn(Date, "now").mockReturnValue(Math.max(PLAN_GENERATION_TEST_NOW, Date.parse(pack.generatedAt)));
    const generate = (query: string) => POST(new Request("http://localhost/api/plans/generate", {
      method: "POST", body: JSON.stringify({ query }),
    }));
    try {
      for (const limit of [20, 10]) {
        const fits = await generate(`Clapham, a £${limit} crawl`);
        expect(fits.status).toBe(200);
        const route = await fits.json();
        expect(route.inferredContext.budgetLimitPence).toBe(limit * 100);
        expect(route.budgetSummary).toMatchObject({ limitPence: limit * 100, withinLimit: true });
        expect(route.budgetSummary.estimatedPerPersonPence).toBeLessThanOrEqual(limit * 100);
        expect(route.stops).toHaveLength(3);
        for (const stop of route.stops) expect(stop.priceEvidence?.source?.observedAt).toEqual(expect.any(String));
      }
      const tight = await generate("Clapham, an £8 crawl");
      expect(tight.status).toBe(422);
      const body = await tight.json();
      expect(body.code).toBe("GROUNDED_CONSTRAINTS_UNSATISFIED");
      const cheapest = body.details.cheapestRoute;
      expect(cheapest.stops).toHaveLength(3);
      expect(cheapest.totalPence).toBeGreaterThan(800);
      expect(cheapest.totalPence).toBe(cheapest.stops.reduce((sum: number, stop: { pricePence: number }) => sum + stop.pricePence, 0));
      expect(body.error).toContain("No 3-stop route in Clapham fits £8.00 for one listed pint at each stop.");
      expect(body.error).toContain(`The cheapest we found is £${(cheapest.totalPence / 100).toFixed(2)}`);
      const shorter = body.details.shorterRoute;
      expect(shorter.totalPence).toBeLessThanOrEqual(800);
      expect(shorter.stops.length).toBeGreaterThan(0);
      expect(shorter.stops.length).toBeLessThan(3);
      expect(body.error).toContain(shorter.stops[0].venueName);
    } finally {
      clock.mockRestore();
    }
  });

  it("uses ORS leg durations for per-stop and route walking minutes when keyed", async () => {
    const durations = [125, 240];
    orsApiKeyMock.mockReturnValue("ork_secret");
    fetchWalkLegRouteMock.mockImplementation(async (from: LngLat, to: LngLat) => ({
      coordinates: [from, to],
      durationSeconds: durations.shift() ?? null,
    }));

    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      body: JSON.stringify({ query: "Four of us after work in Clapham, cheap and lively" }),
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.routeTotals).toMatchObject({
      stopCount: 3,
      estimatedWalkingMinutes: 7,
      distanceBasis: "routed",
    });
    expect(body.stops.map((stop: { walkingMinutesFromPrevious: number | null }) => stop.walkingMinutesFromPrevious))
      .toEqual([null, 3, 4]);
    expect(walkRouteStoreMock.getLeg).toHaveBeenCalledTimes(2);
    expect(walkRouteStoreMock.putLeg).toHaveBeenCalledTimes(2);
  });

  it("still returns 200 and straight-line walking estimates when routing returns null", async () => {
    orsApiKeyMock.mockReturnValue("ork_secret");
    fetchWalkLegRouteMock.mockResolvedValue(null);

    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      body: JSON.stringify({ query: "Four of us after work in Clapham, cheap and lively" }),
    }));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.routeTotals.distanceBasis).toBe("straight-line");
    expect(body.routeTotals.estimatedWalkingMinutes).toEqual(expect.any(Number));
    expect(body.stops.map((stop: { walkingMinutesFromPrevious: number | null }) => stop.walkingMinutesFromPrevious))
      .toEqual([null, expect.any(Number), expect.any(Number)]);
    expect(fetchWalkLegRouteMock).toHaveBeenCalledTimes(2);
  });

  it("does not claim a food ending when official evidence is insufficient", async () => {
    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      body: JSON.stringify({ query: "Late night in Clapham with kebab afterwards" }),
    }));
    const body = await response.json();
    const food = body.endingRecommendations.find((ending: { kind: string }) => ending.kind === "food");

    expect(food.preselected).toBe(false);
    expect(food.options).toEqual([]);
    expect(food.warnings).toContain("Check kitchen hours before you leave the last pub.");
  });

	it("returns an honest unsupported result for Hackney instead of routing Shoreditch", async () => {
    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      body: JSON.stringify({
        query: "A night in Shoreditch",
        context: { nightArea: "shoreditch" },
        intake: generationIntake({ area: { kind: "night-patch", id: "hackney" } }),
      }),
    }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "NIGHT_PATCH_UNSUPPORTED",
      details: { patchId: "hackney" },
	});
	});

	it("fails closed when custom candidates cannot be joined to canonical price evidence", async () => {
    loadConciergeVenuesMock.mockResolvedValueOnce([
      generatedVenue("v1", { cheapestPrice: 9 }),
      generatedVenue("v2", { cheapestPrice: 6 }),
      generatedVenue("v3", { cheapestPrice: 5 }),
      generatedVenue("v4", { cheapestPrice: 4 }),
      generatedVenue("v5", { cheapestPrice: 3 }),
    ]);
    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      body: JSON.stringify({
        query: "Clapham",
        intake: generationIntake({ budget: { tier: "value", limitPence: 1_200 } }),
      }),
    }));
    const body = await response.json();
		expect(response.status).toBe(422);
		expect(body).toMatchObject({
			code: "GROUNDED_CONSTRAINTS_UNSATISFIED",
			details: { rejected: { budgetEvidence: 5 } },
		});
  });

  it("returns no route rather than treating unknown access facts as accessible", async () => {
    loadConciergeVenuesMock.mockResolvedValueOnce([
      generatedVenue("unknown-1"),
      generatedVenue("unknown-2"),
      generatedVenue("unknown-3"),
      generatedVenue("unknown-4"),
    ]);
    const response = await POST(new Request("http://localhost/api/plans/generate", {
      method: "POST",
      body: JSON.stringify({
        query: "Clapham",
        intake: generationIntake({ accessibilityNeeds: ["step-free"] }),
      }),
    }));
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "GROUNDED_CONSTRAINTS_UNSATISFIED",
      details: { rejected: { accessibility: 4 } },
    });
  });

  it("returns no route when a dated route lacks opening evidence", async () => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-07-20T12:00:00.000Z"));
    loadConciergeVenuesMock.mockResolvedValueOnce([
      generatedVenue("ordinary-1"),
      generatedVenue("ordinary-2"),
      generatedVenue("ordinary-3"),
      generatedVenue("ordinary-4"),
    ]);
    try {
      const response = await POST(new Request("http://localhost/api/plans/generate", {
        method: "POST",
        body: JSON.stringify({ intake: generationIntake({
          timeWindow: {
            id: "after-work",
            start: "17:30",
            end: "20:30",
            exactStartIso: "2026-07-20T16:30:00.000Z",
          },
          skipped: [],
        }) }),
      }));
      const body = await response.json();
      expect(response.status).toBe(422);
      expect(body).toMatchObject({ code: "GROUNDED_CONSTRAINTS_UNSATISFIED" });
    } finally {
      clock.mockRestore();
    }
  });
});
