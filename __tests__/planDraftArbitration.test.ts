import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";

import {
  PLAN_DRAFT_KEY,
  PLAN_DRAFT_V2_KEY,
  parsePlanDraftEnvelope,
  readPlanDraftEnvelope,
  writePlanDraftEnvelope,
  type ParsedPlanDraft,
  type StoredPlanDraft,
} from "@/lib/planDraft";
import { DAY_MS } from "@/lib/dayMs";
import { arbitratePlanDrafts, recoverPlanDrafts } from "@/lib/planDraftArbitration";
import {
  createPlanIntakeDraft,
  readPlanIntakeDraftWithMetadata,
  writePlanIntakeDraft,
} from "@/lib/planIntake";
import {
  PLAN_ROUTE_DRAFT_KEY,
  PLAN_ROUTE_DRAFT_V2_KEY,
  parsePlanRouteDraftV2,
  readPlanRouteDraftEnvelope,
  writePlanRouteDraftEnvelope,
  type ParsedPlanRouteDraft,
} from "@/lib/planRouteDraft";
import { createPlanningIntent } from "@/lib/planningIntent";
import { inferNightContext } from "@/lib/nightPlanning";

const NOW = Date.parse("2026-07-24T12:00:00.000Z");

function memoryStorage(options: { throwOnSet?: number } = {}): Storage {
  const values = new Map<string, string>();
  let writes = 0;
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => { values.delete(key); },
    setItem: (key, value) => {
      writes += 1;
      if (options.throwOnSet === writes) throw new Error("blocked");
      values.set(key, String(value));
    },
  };
}

function storedPlan(overrides: Partial<StoredPlanDraft> = {}): StoredPlanDraft {
  return {
    title: "Friday Plan",
    creatorName: "K",
    startTime: "2026-07-24T18:00:00.000Z",
    conciergeQuery: "Quiet pints",
    stops: [{ key: 1, venueId: "venue-a", venueName: "Venue A" }],
    ...overrides,
  };
}

function v2Plan(savedAt: number, overrides: Partial<StoredPlanDraft> = {}): ParsedPlanDraft {
  const storage = memoryStorage();
  expect(writePlanDraftEnvelope(storedPlan(overrides), "manual", storage, savedAt).v2).toBe(true);
  const parsed = readPlanDraftEnvelope(storage, savedAt);
  expect(parsed).not.toBeNull();
  return parsed as ParsedPlanDraft;
}

function routeValue(overrides: Partial<ParsedPlanRouteDraft["value"]> = {}): ParsedPlanRouteDraft["value"] {
  return {
    anchorVenueId: "venue-a",
    anchorSource: "near",
    outcome: "route",
    stops: [
      { key: 1, venueId: "venue-a", venueName: "Venue A", alternatives: [] },
      { key: 2, venueId: "venue-b", venueName: "Venue B", alternatives: [] },
      { key: 3, venueId: "venue-c", venueName: "Venue C", alternatives: [] },
    ],
    alternatives: [],
    nightContext: null,
    routeTotals: null,
    transportBasis: null,
    planningConfidence: null,
    warnings: [],
    groundingProof: fakeProof(NOW + 60 * 60 * 1000),
    operationKey: "operation-1",
    routeRevision: 1,
    routeStale: false,
    ...overrides,
  };
}

function routeDraft(savedAt: number, overrides: Partial<ParsedPlanRouteDraft["value"]> = {}): ParsedPlanRouteDraft {
  const storage = memoryStorage();
  expect(writePlanRouteDraftEnvelope(routeValue(overrides), "plan-generated", storage, savedAt).v2).toBe(true);
  const parsed = readPlanRouteDraftEnvelope(storage, savedAt);
  expect(parsed).not.toBeNull();
  return parsed as ParsedPlanRouteDraft;
}

function intent() {
  const value = createPlanningIntent({
    source: "near",
    cityId: "london",
    acceptedVenueId: "venue-intent",
    acceptedArea: { kind: "night-patch", id: "shoreditch" },
    startsAt: "2026-07-24T20:00:00.000Z",
    displayEvidence: { kind: "directory", observedAt: null },
  }, NOW);
  expect(value).not.toBeNull();
  return value;
}

function fakeProof(expiresAt: number): string {
  const payload = Buffer.from(JSON.stringify({ v: 1, expiresAt }), "utf8").toString("base64url");
  return `${payload}.not-a-trusted-signature`;
}

describe("V2 Plan draft migration", () => {
  it("dual-writes V1 and V2, then prefers the valid V2 envelope", () => {
    const storage = memoryStorage();
    const result = writePlanDraftEnvelope(storedPlan(), "template", storage, NOW);
    expect(result).toMatchObject({ v1: true, v2: true });
    expect(storage.getItem(PLAN_DRAFT_KEY)).not.toBeNull();
    expect(storage.getItem(PLAN_DRAFT_V2_KEY)).not.toBeNull();
    expect(readPlanDraftEnvelope(storage, NOW)).toMatchObject({
      storageVersion: 2,
      savedAt: "2026-07-24T12:00:00.000Z",
      origin: "template",
      legacy: false,
    });
    expect(readPlanDraftEnvelope(storage, NOW + DAY_MS - 1)?.storageVersion).toBe(2);
    expect(readPlanDraftEnvelope(storage, NOW + DAY_MS)).toBeNull();
  });

  it("falls back to populated legacy work without inventing savedAt", () => {
    const legacy = JSON.stringify(storedPlan());
    expect(parsePlanDraftEnvelope(null, legacy, NOW)).toMatchObject({
      storageVersion: 1,
      savedAt: null,
      expiresAt: null,
      legacy: true,
    });
    const storage = memoryStorage();
    writePlanDraftEnvelope(storedPlan(), "template", storage, NOW);
    const laterWork = JSON.stringify({ ...storedPlan(), title: "Later night" });
    expect(parsePlanDraftEnvelope(storage.getItem(PLAN_DRAFT_V2_KEY), laterWork, NOW + DAY_MS)).toMatchObject({
      legacy: true,
      draft: { title: "Later night" },
    });
  });
});

describe("V2 Route draft migration", () => {
  it("keeps the selected pint quote on both stops and swaps through both draft formats", () => {
    const storage = memoryStorage();
    const quote = (venueId: string) => ({
      estimatedPintPricePence: 289,
      priceKind: "listed",
      pintPriceEvidence: {
        venueId,
        pence: 289,
        serving: "pint",
        source: { label: "Pub menu", url: "https://example.com/menu", observedAt: "2026-07-23" },
      },
    } as const);
    const firstQuote = quote("venue-a");
    const swapQuote = quote("venue-x");
    const pricedStops = routeValue().stops.map((stop, index) => {
      if (index === 0) {
        return {
          ...stop, ...firstQuote,
          alternatives: [{ venueId: "venue-x", venueName: "Venue X", ...swapQuote }],
        };
      }
      return index === 1 ? { ...stop, ...firstQuote } : stop;
    });
    expect(writePlanRouteDraftEnvelope(routeValue({ stops: pricedStops }), "plan-generated", storage, NOW))
      .toMatchObject({ v1: true, v2: true });
    for (const key of [PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]) {
      const { stops } = JSON.parse(storage.getItem(key)!);
      expect(stops[0]).toMatchObject({ ...firstQuote, alternatives: [swapQuote] });
      expect(stops[1]).toMatchObject({ venueId: "venue-b", estimatedPintPricePence: 289, priceKind: "estimated" });
      expect(stops[1]).not.toHaveProperty("pintPriceEvidence");
    }
    expect(readPlanRouteDraftEnvelope(storage, NOW)?.value.stops[0])
      .toMatchObject({ ...firstQuote, alternatives: [swapQuote] });
  });

  it("drops stored drink prices that disagree with selected category", () => {
    const wine = {
      category: "wine", pence: 550, serving: null, source: "community",
      reportedAt: "2026-07-23T12:00:00.000Z",
    } as const;
    const stops = routeValue().stops.map((stop, index) => index === 0
      ? { ...stop, selectedDrinkPriceEvidence: wine, alternatives: [{
          venueId: "venue-x", venueName: "Venue X", selectedDrinkPriceEvidence: wine,
        }] }
      : stop);
    for (const context of [
      null,
      inferNightContext("cocktails in Soho", new Date(NOW)).context,
      inferNightContext("beer in Soho", new Date(NOW)).context,
      { ...inferNightContext("wine in Soho", new Date(NOW)).context, zeroProof: true },
    ]) {
      const storage = memoryStorage();
      writePlanRouteDraftEnvelope(routeValue({
        stops,
        alternatives: [{ venueId: "venue-y", venueName: "Venue Y", selectedDrinkPriceEvidence: wine }],
        nightContext: context,
      }), "plan-generated", storage, NOW);
      const restoredDraft = readPlanRouteDraftEnvelope(storage, NOW)?.value;
      const restored = restoredDraft?.stops[0];
      expect(restored?.selectedDrinkPriceEvidence).toBeUndefined();
      expect(restored?.alternatives[0]?.selectedDrinkPriceEvidence).toBeUndefined();
      expect(restoredDraft?.alternatives[0]?.selectedDrinkPriceEvidence).toBeUndefined();
    }
  });

  it("rejects inconsistent outcome, anchor, and Stop counts", () => {
    const storage = memoryStorage();
    writePlanRouteDraftEnvelope(routeValue(), "plan-generated", storage, NOW);
    const envelope = JSON.parse(storage.getItem(PLAN_ROUTE_DRAFT_V2_KEY) ?? "{}") as Record<string, unknown>;
    // One Stop is a listed route size now (lib/planStopCount.ts), so it parses.
    envelope.stops = [routeValue().stops[0]];
    expect(parsePlanRouteDraftV2(JSON.stringify(envelope), NOW)).toMatchObject({
      value: { outcome: "route" },
    });
    // A count outside the table is still rejected.
    expect(parsePlanRouteDraftV2(JSON.stringify({ ...envelope, stops: [] }), NOW)).toBeNull();

    const wrongAnchor = {
      ...envelope,
      stops: routeValue().stops,
      anchorVenueId: "venue-other",
    };
    expect(parsePlanRouteDraftV2(JSON.stringify(wrongAnchor), NOW)).toBeNull();
  });
});

describe("pure Plan draft arbitration", () => {
  it("keeps populated legacy Plan work ahead of a newer PlanningIntent", () => {
    const legacyPlan = parsePlanDraftEnvelope(null, JSON.stringify(storedPlan()), NOW);
    const result = arbitratePlanDrafts({
      planDraft: legacyPlan,
      planningIntent: intent(),
    });
    expect(result.acceptedVenueId).toEqual({ value: "venue-a", source: "plan-legacy" });
    expect(result.startsAt).toEqual({
      value: "2026-07-24T18:00:00.000Z",
      source: "plan-legacy",
    });
    expect(result.conflicts).toContainEqual(expect.objectContaining({
      code: "intent-preserved-existing",
      recoveryAction: "review-existing-plan",
    }));
  });

  it("lets intent fill missing fields only, then remembered area, then defaults", () => {
    const fromIntent = arbitratePlanDrafts({
      planningIntent: intent(),
      rememberedArea: { kind: "patch", id: "camden" },
    });
    expect(fromIntent.acceptedVenueId).toEqual({
      value: "venue-intent",
      source: "planning-intent",
    });
    expect(fromIntent.area).toEqual({
      value: { kind: "night-patch", id: "shoreditch" },
      source: "planning-intent",
    });

    const withoutIntent = arbitratePlanDrafts({
      rememberedArea: { kind: "patch", id: "camden" },
      defaults: { acceptedVenueId: "default-venue" },
    });
    expect(withoutIntent.acceptedVenueId).toEqual({ value: "default-venue", source: "default" });
    expect(withoutIntent.area).toEqual({
      value: { kind: "night-patch", id: "camden" },
      source: "remembered-area",
    });
  });

  it("inspects B without replacing anchor A until Make it Stop 1 is explicit", () => {
    const plan = v2Plan(NOW);
    const inspected = arbitratePlanDrafts({
      planDraft: plan,
      url: { surface: "map", selectedVenueId: "venue-b", replaceAnchor: false },
    });
    expect(inspected.inspectionVenueId.value).toBe("venue-b");
    expect(inspected.acceptedVenueId.value).toBe("venue-a");
    expect(inspected.conflicts).toContainEqual(expect.objectContaining({
      code: "inspection-not-anchor",
      recoveryAction: "make-it-stop-1",
    }));

    const replaced = arbitratePlanDrafts({
      planDraft: plan,
      url: { surface: "map", selectedVenueId: "venue-b", replaceAnchor: true },
    });
    expect(replaced.acceptedVenueId).toEqual({ value: "venue-b", source: "explicit-url" });
    expect(replaced.conflicts).toContainEqual(expect.objectContaining({ code: "anchor-replaced" }));
  });
});

describe("request references to an existing generated route", () => {
  function correlatedRequest(route: ParsedPlanRouteDraft, savedAt = NOW + 1000) {
    return v2Plan(savedAt, {
      title: "Our next night",
      stops: route.value.stops.map(({ key, venueId, venueName }) => ({ key, venueId, venueName })),
      routeReference: { savedAt: new Date(NOW).toISOString(), operationKey: "operation-1" },
      acceptedAnchor: {
        venueId: "venue-a", source: "near", cityId: "london", acceptedArea: null,
        startsAt: null, expiresAt: new Date(NOW + 60 * 60 * 1000).toISOString(),
      },
    });
  }

  it.each(["missing", "operation", "writer-date", "later-than-request", "stops", "anchor", "copies", "expired", "stale", "ambiguous"] as const)(
    "does not certify an older route when its reference has a %s conflict", (conflict) => {
      const route = routeDraft(NOW);
      const plan = correlatedRequest(route);
      const legacyDraft = structuredClone(plan.draft);
      if (conflict === "missing") delete plan.draft.routeReference;
      if (conflict === "operation") plan.draft.routeReference!.operationKey = "other-operation";
      if (conflict === "writer-date") plan.draft.routeReference!.savedAt = new Date(NOW - 1).toISOString();
      if (conflict === "later-than-request") plan.savedAt = new Date(NOW - 1).toISOString();
      if (conflict === "stops") plan.draft.stops[1]!.venueId = "other-pub";
      if (conflict === "anchor") plan.draft.acceptedAnchor!.source = "map-search";
      if (conflict === "expired") { route.value.groundingProof = null; route.value.routeStale = true; }
      if (conflict === "stale") route.value.routeStale = true;
      const recovered = recoverPlanDrafts({
        plan, legacyDraft: conflict === "copies" ? { ...legacyDraft, routeReference: undefined } : plan.draft,
        intake: null, route: { ...route, ambiguous: conflict === "ambiguous" },
      });
      if (conflict === "later-than-request") {
        expect(recovered).toMatchObject({ routeWins: true, sessionWins: false });
      } else if (conflict === "copies" || conflict === "ambiguous") {
        expect(recovered).toMatchObject({ acceptanceUnavailable: true, planDraft: null });
      } else {
        expect(recovered).toMatchObject({ sessionWins: true, acceptanceUnavailable: false });
      }
    },
  );
});

describe("request-only recovery", () => {
  const cleared = storedPlan({ stops: [], conciergeQuery: "", routeReference: null });
  const options = { source: "near", cityId: "manchester", acceptedVenueId: "venue-mcr-1lwo5lo",
    acceptedArea: null, startsAt: null, displayEvidence: { kind: "directory", observedAt: null } } as const;

  function expiredGeneration(malformedProof = false, format: "v1" | "v2" = "v1") {
    const session = memoryStorage();
    const local = memoryStorage();
    const routeTime = NOW + 1000;
    const proofExpiresAt = routeTime + 2 * 60 * 60 * 1000;
    const proof = fakeProof(proofExpiresAt);
    const nightContext = { ...inferNightContext("Clapham tonight").context, stopCount: 3 as const };
    expect(writePlanDraftEnvelope(cleared, "manual", session, NOW).v2).toBe(true);
    expect(writePlanRouteDraftEnvelope(routeValue({ nightContext, groundingProof: proof }), "plan-generated", local, routeTime).v1).toBe(true);
    if (format === "v1") local.removeItem(PLAN_ROUTE_DRAFT_V2_KEY);
    const savedAt = new Date(routeTime).toISOString();
    const blank = createPlanIntakeDraft();
    expect(writePlanIntakeDraft({ ...blank, answers: { ...blank.answers, area: "clapham", stopCount: 3, stopCountSource: "text" } },
      local, routeTime, { savedAt, operationKey: "operation-1" }, { nightArea: "clapham" })).toBe(true);
    const freshRoute = readPlanRouteDraftEnvelope(local, proofExpiresAt)!;
    if (malformedProof) {
      const raw = JSON.parse(local.getItem(PLAN_ROUTE_DRAFT_KEY)!);
      local.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify({ ...raw, groundingProof: "malformed-proof" }));
    }
    const readAt = malformedProof ? routeTime : proofExpiresAt + 1;
    const plan = readPlanDraftEnvelope(session, readAt)!;
    const route = readPlanRouteDraftEnvelope(local, readAt)!;
    const intake = readPlanIntakeDraftWithMetadata(local, readAt)!;
    expect(route).toMatchObject({ savedAt, legacy: format === "v1", value: {
      groundingProof: null, operationKey: "operation-1", routeStale: true,
    } });
    return { plan, legacyDraft: plan.draft, intake, route, freshRoute, proof, readAt, session, local };
  }

  it.each([false, true])("recovers correlated route stops without usable proof, malformed: %s", (malformedProof) => {
    const { plan, legacyDraft, intake, route, freshRoute, proof } = expiredGeneration(malformedProof);
    const input = { plan, legacyDraft, intake, route };
    expect(freshRoute.value).toMatchObject({ groundingProof: proof, routeStale: false });
    expect(recoverPlanDrafts({ ...input, route: freshRoute }))
      .toMatchObject({ requestOnly: false, routeWins: true, acceptanceUnavailable: false });
    expect(input.route.value.stops.map((stop) => stop.venueId)).toEqual(["venue-a", "venue-b", "venue-c"]);
    const recovered = recoverPlanDrafts(input);
    expect(recovered).toMatchObject({
      requestOnly: false, routeWins: true, acceptanceUnavailable: true,
      planDraft: null, recoveredDraft: null, planningIntent: null, preserveStoredDrafts: true,
      intakeDraft: input.intake, retainedPreviewReference: input.intake.routeReference,
    });
    expect(recovered.intent.stopCount).toBe(3);
  });

  it.each(["v1", "v2"] as const)("starts from a newer accepted pub before an expired local %s route", (format) => {
    const { intake, route, readAt, freshRoute } = expiredGeneration(false, format);
    const planningIntent = createPlanningIntent(options, readAt)!;
    const input = { plan: null, legacyDraft: null, intake, route, planningIntent };
    expect(recoverPlanDrafts(input)).toMatchObject({
      routeWins: false, requestOnly: true, preserveStoredDrafts: true,
      planningIntent: { acceptedVenueId: options.acceptedVenueId, acceptedAt: new Date(readAt).toISOString() },
      intakeDraft: null, requestIntake: null, retainedPreviewReference: null,
    });
    expect(recoverPlanDrafts({ ...input, intake: null })).toMatchObject({
      routeWins: false, requestOnly: true, preserveStoredDrafts: true, planningIntent,
    });
    expect(recoverPlanDrafts({ ...input, route: freshRoute })).toMatchObject({
      routeWins: true, requestOnly: false, planningIntent: null,
    });
    const sameDate = createPlanningIntent(options, Date.parse(intake.savedAt));
    expect(recoverPlanDrafts({ ...input, planningIntent: sameDate })).toMatchObject({
      routeWins: true, requestOnly: false, planningIntent: null, retainedPreviewReference: intake.routeReference,
    });
    expect(recoverPlanDrafts({ ...input, route: { ...route, ambiguous: true } })).toMatchObject({
      requestOnly: false, planningIntent: null, retainedPreviewReference: null,
    });
    expect(recoverPlanDrafts({ ...input, intake: { ...intake, savedAt: new Date(readAt + 1).toISOString() } })).toMatchObject({
      routeWins: true, requestOnly: false, planningIntent: null,
    });
  });

  it.each(["v1", "v2"] as const)("keeps a saved provisional %s pub as a request before and after release", (format) => {
    const { intake, route, readAt } = expiredGeneration();
    const intent = createPlanningIntent(options, readAt)!;
    const editedAt = readAt + 1000;
    const session = memoryStorage({ throwOnSet: format === "v1" ? 2 : undefined });
    const namedStop = { key: 1, venueId: intent.acceptedVenueId, venueName: "Our pub" };
    const accepted = storedPlan({
      title: "Our title", stops: [namedStop], provisionalStop: true, acceptedAnchor: {
        venueId: intent.acceptedVenueId, source: intent.source, cityId: intent.cityId,
        acceptedArea: intent.acceptedArea, startsAt: intent.startsAt, expiresAt: intent.expiresAt,
      },
    });
    expect(writePlanDraftEnvelope(accepted, "planning-intent", session, editedAt)).toMatchObject({
      v1: true, v2: format === "v2",
    });
    const plan = readPlanDraftEnvelope(session, editedAt)!;
    const legacyDraft = parsePlanDraftEnvelope(null, session.getItem(PLAN_DRAFT_KEY), editedAt)!.draft;
    const input = { plan, legacyDraft, intake, route, planningIntent: intent };
    expect(recoverPlanDrafts(input)).toMatchObject({
      requestOnly: true, provisionalRequest: true, preserveStoredDrafts: true,
      recoveredDraft: { title: "Our title", stops: [namedStop] }, planDraft: { savedAt: plan.savedAt },
      intakeDraft: null,
    });
    expect(recoverPlanDrafts({ ...input, route: null })).toMatchObject({
      requestOnly: true, provisionalRequest: true, preserveStoredDrafts: true,
      recoveredDraft: { stops: [namedStop], provisionalStop: true },
      planningIntent: intent, intakeDraft: null,
    });
    expect(recoverPlanDrafts({ ...input, legacyDraft: { ...legacyDraft, acceptedAnchor: undefined } }).provisionalRequest).toBe(false);
    if (format === "v2") {
      expect(recoverPlanDrafts({ ...input, legacyDraft: null, legacyDraftMissing: true })).toMatchObject({
        requestOnly: true, provisionalRequest: true, planningIntent: intent,
        recoveredDraft: { title: "Our title", stops: [namedStop] },
      });
      expect(recoverPlanDrafts({ ...input, legacyDraft: null }).provisionalRequest).toBe(false);
      const differentDate = { ...legacyDraft, provisionalSavedAt: new Date(editedAt - 1).toISOString() };
      expect(recoverPlanDrafts({ ...input, legacyDraft: differentDate, legacyDraftMissing: true }).provisionalRequest).toBe(false);
      session.setItem(PLAN_DRAFT_KEY, JSON.stringify({ ...legacyDraft, provisionalStop: undefined, provisionalSavedAt: undefined }));
      const unmarkedLegacy = parsePlanDraftEnvelope(null, session.getItem(PLAN_DRAFT_KEY), editedAt)!.draft;
      expect(readPlanDraftEnvelope(session, editedAt)?.draft.provisionalStop).toBe(true);
      expect(recoverPlanDrafts({ ...input, legacyDraft: unmarkedLegacy })).toMatchObject({
        provisionalRequest: false, retainedPreviewReference: null, planningIntent: null,
      });
    }

    const releasedDraft = { ...legacyDraft, acceptedAnchor: undefined, routeReference: null };
    const released = { ...plan, draft: releasedDraft };
    const releasedInput = { ...input, plan: released, legacyDraft: releasedDraft, planningIntent: null };
    expect(recoverPlanDrafts(releasedInput)).toMatchObject({
      requestOnly: true, provisionalRequest: true, preserveStoredDrafts: true,
      recoveredDraft: { stops: [namedStop], routeReference: null }, planningIntent: null,
    });
    // The same one-stop shape can be a genuine route edit whose Local save
    // refused. Its older, different Local route cannot establish provenance.
    const genuineEdit = { ...releasedDraft, provisionalStop: undefined, provisionalSavedAt: undefined };
    expect(recoverPlanDrafts({ ...releasedInput, plan: { ...released, draft: genuineEdit }, legacyDraft: genuineEdit })).toMatchObject({
      requestOnly: false, provisionalRequest: false,
    });
  });

  it.each(["missing-intake", "revoked-intake", "operation", "route-date", "answers", "ambiguous", "undated-route", "undated-request", "later-clear"] as const)(
    "keeps the request when an expired route has %s", (conflict) => {
      const { plan, legacyDraft, intake, route, readAt } = expiredGeneration();
      if (conflict === "revoked-intake") intake.routeReference = null;
      if (conflict === "operation") intake.routeReference!.operationKey = "other-operation";
      if (conflict === "route-date") intake.routeReference!.savedAt = new Date(NOW).toISOString();
      if (conflict === "answers") intake.draft.answers.stopCount = 2;
      if (conflict === "undated-route") route.savedAt = null;
      if (conflict === "undated-request") { plan.savedAt = null; plan.legacy = true; }
      if (conflict === "later-clear") plan.savedAt = new Date(readAt).toISOString();
      const recovered = recoverPlanDrafts({
        plan, legacyDraft, intake: conflict === "missing-intake" ? null : intake,
        route: { ...route, ambiguous: conflict === "ambiguous" },
      });
      expect(recovered).toMatchObject({ requestOnly: true, routeWins: false, recoveredDraft: { stops: [], routeReference: null } });
    },
  );
});
