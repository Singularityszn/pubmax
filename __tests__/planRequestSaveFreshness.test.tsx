// @vitest-environment jsdom

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/components/plan/usePlanActionAccount", () => ({ usePlanActionAccount: () => () => true, usePlanActionRecovery: () => false }));
vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) =>
    createElement("a", { href, className }, children),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/plan",
  useRouter: () => ({
    back: () => undefined,
    forward: () => undefined,
    refresh: () => undefined,
    push: () => undefined,
    replace: () => undefined,
    prefetch: () => Promise.resolve(),
  }),
}));
const authSeedFixture = vi.hoisted(() => ({
  user: null as { id: string; user_metadata?: Record<string, unknown> } | null,
  handle: null as string | null,
  identityResolved: true,
}));
vi.mock("@/lib/authClient", async (original) => (await import("./helpers/planComposerHarness")).composerAuthClientMock(await original<typeof import("@/lib/authClient")>(), () => !!authSeedFixture.user));
vi.mock("@/lib/abortableDelay", async (original) => (await import("./helpers/planComposerHarness")).composerDelayMock(await original<typeof import("@/lib/abortableDelay")>()));
vi.mock("@/lib/authedFetch", async (original) => (await import("./helpers/planComposerHarness")).composerAuthMocks(
  await original<typeof import("@/lib/authedFetch")>(), () => ({ signedIn: !!authSeedFixture.user, identityResolved: authSeedFixture.identityResolved }),
));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ ...authSeedFixture, session: null, loading: false }),
}));
vi.mock("@/components/plan/PlanCultureOpener", () => ({ default: () => null }));
vi.mock("@/components/wanted/WantedPlanChips", () => ({ default: () => null }));
vi.mock("@/components/plan/PlanRouteMiniMap", () => ({ default: () => null }));
vi.mock("@/lib/analytics", () => ({ trackEvent: () => undefined, trackMeaningfulCoreAction: () => undefined, laneSourceFromSearch: () => null }));
import { settlePlanComposer as settle } from "./helpers/planComposerHarness";
import { startNewRequest } from "./helpers/planRequestQuestion";
import { defaultLondonStartInput, PLAN_INTAKE_STORAGE_KEY, readPlanIntakeDraftWithMetadata } from "@/lib/planIntake";
import { PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY } from "@/lib/planRouteDraft";
import { transferGeneratedRouteToDraft } from "@/lib/mapRouteTransfer";
import { parsePlanGenerationIntake } from "@/lib/planGenerationIntake";
import { reconcilePlanContext } from "@/lib/planGenerationContext";
import { registerPlanSaveSuite, GENERATED, START, T0, TIME_EDITS, blockStorageWrites, competingProof, confirmFreshAsk, editInput, editTuneControl, fetchMock, generateFromDescription, generateWithServerContext, mountComposer, newProof, oldProof, openTune, pinClock, reconciledGenerationContext, regenerate, rejectRouteWrites, remountComposer, saveRoute, seedCurrentRouteBeforeFailedGeneration, seedStaleRoute, seedTimedRoute, seedTuneRoute, sortAgainFromTune } from "./helpers/planRequestSaveHarness";

registerPlanSaveSuite(authSeedFixture);

describe("request save age with an unchanged stale route", () => {
  it("saves failed-generation staleness without advancing the route date", async () => {
    const advance = pinClock();
    seedCurrentRouteBeforeFailedGeneration();
    await mountComposer();
    expect(document.querySelector("#plan-route-stale-title")).toBeNull();
    await openTune();
    advance(1000);
    fetchMock.mockImplementation(async () => new Response("{}", { status: 503 }));
    await sortAgainFromTune();
    expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
      savedAt: "2026-11-03T12:00:00.000Z", routeStale: true,
      stops: [{ venueId: "venue-a", venueName: "Pub A" }],
    });
    advance(2000);
    await remountComposer();
    expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
    expect(document.querySelector("#plan-lock-hint")?.textContent).toBe("Refresh the route before locking it in.");
    expect(readPlanDraftEnvelope(sessionStorage)?.savedAt).toBe("2026-11-03T12:00:00.000Z");
  });

  it.each(["failure", "empty", "anchor-conflict"].flatMap((outcome) => [false, true].map((samePub) => ({ outcome, samePub }))))(
    "does not redate an unchanged route after $outcome with matching pubs $samePub", async ({ outcome, samePub }) => {
    const advance = pinClock();
    seedCurrentRouteBeforeFailedGeneration();
    const initial = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
    await mountComposer();
    expect(document.querySelector("#plan-route-stale-title")).toBeNull();
    await openTune();
    advance(1000);
    const competing = {
      ...initial, savedAt: "2026-11-03T12:00:01.000Z",
      routeStale: true,
      stops: [{ key: 1, venueId: samePub ? "venue-a" : "venue-b", venueName: samePub ? "Pub A" : "Pub B", alternatives: [] }],
      groundingProof: competingProof, createOperationKey: "competing-operation",
      nightContext: { ...GENERATED.inferredContext, nightArea: "piccadilly-soho", transportConstraints: ["walking"] },
    };
    localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify(competing));
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(outcome === "anchor-conflict"
      ? { outcome: "anchor-conflict", message: "Keep this pub" } : { stops: [] }), {
      status: outcome === "failure" ? 503 : 200,
      headers: { "content-type": "application/json" },
    }));
    advance(2000);
    await sortAgainFromTune();
    expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
    expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toEqual(competing);
    await remountComposer();
    expect(document.querySelector(".planStop__name")?.textContent).toBe(samePub ? "Pub A" : "Pub B");
    expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
      savedAt: "2026-11-03T12:00:01.000Z", createOperationKey: "competing-operation",
      nightContext: { nightArea: "piccadilly-soho", transportConstraints: ["walking"] },
    });
    },
  );

  it.each([false, true].flatMap((localBlocked) => [false, true].map((legacy) => ({ localBlocked, legacy }))))("preserves missing-intake count across reloads, blocked: $localBlocked, legacy: $legacy", async ({ localBlocked, legacy }) => {
    const advance = pinClock();
    seedStaleRoute();
    localStorage.removeItem(PLAN_INTAKE_STORAGE_KEY);
    const draft = readPlanDraftEnvelope(sessionStorage)!.draft;
    writePlanDraftEnvelope({ ...draft, requestedStopCount: 5 }, "manual", sessionStorage, T0);
    if (legacy) {
      const undated = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
      delete undated.savedAt;
      localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify(undated));
    }
    const session = blockStorageWrites("sessionStorage");
    const local = localBlocked ? blockStorageWrites("localStorage") : localStorage;
    const route = local.getItem(PLAN_ROUTE_DRAFT_KEY);
    advance(1000);
    await mountComposer();
    advance(2000);
    await remountComposer();
    advance(3000);
    await remountComposer();
    await openTune();
    expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("5");
    expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(route);
    expect(readPlanDraftEnvelope(session)?.draft.requestedStopCount).toBe(5);
    expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBeNull();
    if (localBlocked) {
      expect(readPlanDraftEnvelope(session)?.draft).toEqual({ ...draft, requestedStopCount: 5 });
      expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Night");
      expect(document.body.textContent).toContain("Shown on the invite as @Captain");
      expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).toBe(START);
      expect(document.body.textContent).not.toContain("Your changes could not be saved on this device");
    }
    advance(4000);
    await editInput("#plan-concierge-query", "Clapham tonight");
    if (localBlocked) {
      expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBeNull();
    } else {
      expect(readPlanIntakeDraftWithMetadata(local)).toMatchObject({
        savedAt: "2026-11-03T12:00:04.000Z", draft: { answers: { stopCount: 5 } },
      });
    }
    await sortAgainFromTune();
    const generation = fetchMock.mock.calls.find(([input]) => String(input).includes("/api/plans/generate"))!;
    expect(JSON.parse(String(generation[1]?.body))).toMatchObject({ intake: { stopCount: 5 }, context: { stopCount: 5 } });
  });

  it("does not overwrite a newer competing route during a request-only edit", async () => {
    const advance = pinClock();
    seedStaleRoute();
    await mountComposer();
    const originalSession = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
    advance(1000);
    const competing = {
      ...JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!),
      savedAt: "2026-11-03T12:00:01.000Z", groundingProof: competingProof, createOperationKey: "competing-operation",
      nightContext: { ...GENERATED.inferredContext, nightArea: "soho" },
    };
    localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify(competing));
    advance(2000);
    await editInput("#plan-title", "Our night");
    expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toEqual(competing);
    expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(originalSession);
    expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
  });

  it("does not overwrite a newer route saved between recovery and the first copy", async () => {
    const advance = pinClock();
    seedStaleRoute();
    const local = localStorage;
    const competing = JSON.stringify({
      ...JSON.parse(local.getItem(PLAN_ROUTE_DRAFT_KEY)!),
      savedAt: "2026-11-03T12:00:01.000Z", groundingProof: competingProof, createOperationKey: "competing-operation",
    });
    let reads = 0;
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => {
        if (key === PLAN_ROUTE_DRAFT_KEY && ++reads === 2) {
          expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Night");
          expect(local.getItem(key)).not.toBe(competing);
          local.setItem(key, competing);
        }
        return local.getItem(key);
      },
      setItem: local.setItem.bind(local), removeItem: local.removeItem.bind(local),
      clear: local.clear.bind(local), key: local.key.bind(local), get length() { return local.length; },
    } satisfies Storage);
    advance(2000);
    await mountComposer();
    expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(competing);
    expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
  });

  it("keeps generated proof and route age while saving a later request edit", async () => {
    const advance = pinClock();
    seedStaleRoute();
    await mountComposer();
    await openTune();
    await editInput("#plan-concierge-query", "Clapham tonight");
    advance(1000);
    await sortAgainFromTune();
    const route = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
    expect(JSON.parse(route!)).toMatchObject({
      savedAt: "2026-11-03T12:00:01.000Z", groundingProof: newProof, routeStale: false,
    });
    advance(2000);
    await editInput("#plan-title", "Our night");
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(route);
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      savedAt: "2026-11-03T12:00:02.000Z", draft: { title: "Our night" },
    });
    expect(await saveRoute()).toMatchObject({ title: "Our night", groundingProof: newProof });
  });

  it("does not submit a recovered start time whose night has passed", async () => {
    const advance = pinClock();
    seedStaleRoute();
    await mountComposer();
    await editInput("#plan-time", "2026-11-03T20:00");
    // Two hours after that start, on the same draft, the night has begun
    // without this plan: the start is in the past and the lock refuses it.
    advance(10 * 60 * 60 * 1000);
    await remountComposer();
    const request = await regenerate();
    const submitted = request.planStartIso as string | undefined;
    expect(submitted).toBeDefined();
    expect(Date.parse(submitted!)).toBeGreaterThan(Date.now());
    expect(document.querySelector<HTMLInputElement>("#plan-time")!.value).toBe(defaultLondonStartInput());
  });

  it("refreshes a start that passed while the page stayed open before it submits", async () => {
    const advance = pinClock();
    seedStaleRoute();
    await mountComposer();
    await editInput("#plan-time", "2026-11-03T20:00");
    advance(10 * 60 * 60 * 1000);
    const request = await regenerate();
    expect(Date.parse(request.planStartIso as string)).toBeGreaterThan(Date.now());
    expect(document.querySelector<HTMLInputElement>("#plan-time")!.value).toBe(defaultLondonStartInput());
  });

  it("restores the latest session start time after an earlier local-only exact-time edit", async () => {
    const advance = pinClock();
    seedStaleRoute();
    const session = blockStorageWrites("sessionStorage");
    const local = rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]);
    const route = local.getItem(PLAN_ROUTE_DRAFT_KEY);
    await mountComposer();
    advance(1000);
    await editInput("#plan-time", "2026-11-03T20:00");
    expect(readPlanIntakeDraftWithMetadata(local)?.savedAt).toBe("2026-11-03T12:00:01.000Z");
    vi.stubGlobal("sessionStorage", session);
    vi.stubGlobal("localStorage", local);
    blockStorageWrites("localStorage");
    advance(2000);
    await remountComposer();
    advance(3000);
    await editInput("#plan-time", "2026-11-03T21:00");
    expect(readPlanDraftEnvelope(session)?.savedAt).toBe("2026-11-03T12:00:03.000Z");
    expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(route);
    expect(document.body.textContent).toContain("Opening and travel checks are unavailable for this restored draft.");
    expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
    advance(4000);
    await remountComposer();
    expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).toBe("2026-11-03T21:00");
    const request = await regenerate();
    expect(request.intake).toMatchObject({ timeWindow: { exactStartIso: "2026-11-03T21:00:00.000Z" } });
    const saved = await saveRoute();
    expect(saved.startTime).toBe("2026-11-03T21:00:00.000Z");
    expect(saved.groundingProof).toBe(newProof);
  });

  it.each([
    { field: "start time", selector: "#plan-time", value: "2026-11-03T20:00", stored: "startTime" },
    { field: "description", selector: "#plan-concierge-query", value: "Clapham tonight", stored: "conciergeQuery" },
    { field: "title", selector: "#plan-title", value: "Our night", stored: "title" },
  ].flatMap((testCase) => [false, true].map((routeBlocked) => ({ ...testCase, routeBlocked }))))("dates a $field edit without redating or renaming the route, blocked: $routeBlocked", async ({ selector, value, stored, routeBlocked }) => {
    const advance = pinClock();
    seedStaleRoute();
    localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify({
      ...JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!), routeNight: { nightArea: "clapham", daypart: "evening" },
    }));
    const local = routeBlocked ? rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]) : localStorage;
    const route = local.getItem(PLAN_ROUTE_DRAFT_KEY);
    await mountComposer();
    if (selector === "#plan-concierge-query") await openTune();
    advance(1000);
    await editInput(selector, value);
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      savedAt: "2026-11-03T12:00:01.000Z", draft: { [stored]: value },
    });
    expect(readPlanIntakeDraftWithMetadata(local)?.savedAt).toBe("2026-11-03T12:00:01.000Z");
    expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(route);
    advance(2000);
    await remountComposer();
    expect(document.querySelector("#plan-result-title")?.textContent).toBe("Tonight in Clapham");
    if (selector === "#plan-concierge-query") await openTune();
    expect(document.querySelector<HTMLInputElement>(selector)?.value).toBe(value);
  });

  it("keeps a selected count through session-only recovery, generation and saving", async () => {
    const advance = pinClock();
    seedStaleRoute();
    const local = blockStorageWrites("localStorage");
    const route = local.getItem(PLAN_ROUTE_DRAFT_KEY);
    await mountComposer();
    await openTune();
    advance(1000);
    await act(async () => {
      const picker = document.querySelector<HTMLSelectElement>("#plan-context-stops")!;
      picker.value = "5";
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({ savedAt: "2026-11-03T12:00:01.000Z", draft: { requestedStopCount: 5 } });
    expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(route);
    advance(2000);
    await remountComposer();
    await openTune();
    expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("5");
    await editInput("#plan-concierge-query", "Clapham tonight");
    fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(String(input).includes("/api/plans/generate") ? {
      ...GENERATED,
      inferredContext: { ...GENERATED.inferredContext, stopCount: 5 },
      stops: [
        { venueId: "venue-a", venueName: "Pub A" },
        { venueId: "venue-b", venueName: "Pub B" },
        { venueId: "venue-c", venueName: "Pub C" },
        { venueId: "venue-d", venueName: "Pub D" },
        { venueId: "venue-e", venueName: "Pub E" },
      ],
    } : []), { status: 200, headers: { "content-type": "application/json" } }));
    await sortAgainFromTune();
    const generation = fetchMock.mock.calls.find(([input]) => String(input).includes("/api/plans/generate"))!;
    expect(JSON.parse(String(generation[1]?.body))).toMatchObject({ intake: { stopCount: 5 }, context: { stopCount: 5 } });
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCount).toBe(5);
    expect((await saveRoute()).groundingProof).toBe(newProof);
  });

  it("does not backdate an edit that returns a request field to its original value", async () => {
    const advance = pinClock();
    seedStaleRoute();
    rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]);
    await mountComposer();
    advance(1000);
    await editInput("#plan-title", "Changed night");
    advance(2000);
    await editInput("#plan-title", "Night");
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({ savedAt: "2026-11-03T12:00:02.000Z", draft: { title: "Night" } });
    advance(3000);
    await remountComposer();
    expect(readPlanDraftEnvelope(sessionStorage)?.savedAt).not.toBe("2026-11-03T12:00:00.000Z");
  });

  it("dates an intake access edit while preserving the stored route and UNKNOWN stop intent", async () => {
    const advance = pinClock();
    seedStaleRoute(true);
    const local = rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]);
    const route = local.getItem(PLAN_ROUTE_DRAFT_KEY);
    await mountComposer();
    advance(1000);
    await act(async () => {
      [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find((button) => button.textContent === "Step-free access")!.click();
    });
    await settle();
    expect(readPlanIntakeDraftWithMetadata(local)).toMatchObject({
      savedAt: "2026-11-03T12:00:01.000Z", draft: { answers: { accessibilityNeeds: ["step-free"] } },
    });
    expect(readPlanDraftEnvelope(sessionStorage)?.savedAt).toBe("2026-11-03T12:00:01.000Z");
    expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(route);
    advance(2000);
    await remountComposer();
    expect(document.querySelector('[aria-label="Choose accessibility needs"] button')?.getAttribute("aria-pressed")).toBe("true");
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCount).toBeUndefined();
    const request = await regenerate();
    expect(request.intake).toMatchObject({ accessibilityNeeds: ["step-free"] });
    expect(request.intake).not.toHaveProperty("stopCount");
    expect((await saveRoute()).groundingProof).toBe(newProof);
  });

  it("keeps the age and proof of an unchanged copy when local route writes fail", async () => {
    const advance = pinClock();
    seedStaleRoute();
    const local = rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]);
    const route = local.getItem(PLAN_ROUTE_DRAFT_KEY);
    advance(1000);
    await mountComposer();
    expect(readPlanDraftEnvelope(sessionStorage)?.savedAt).toBe("2026-11-03T12:00:00.000Z");
    expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(route);
    advance(2000);
    await remountComposer();
    expect(JSON.parse(local.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({ groundingProof: oldProof, createOperationKey: "old-operation" });
    expect(document.body.textContent).not.toContain("route details, checks and starting pub could not be saved");
  });
});

it("retains an explicit Tune budget edit after restoring paired route records", async () => {
  const advance = pinClock();
  const payload = btoa(JSON.stringify({ v: 1, expiresAt: T0 + 3_600_000 }));
  expect(transferGeneratedRouteToDraft({
    ...GENERATED,
    inferredContext: { ...GENERATED.inferredContext, budget: "standard", budgetLimitPence: null, transportConstraints: [] },
    groundingProof: `${payload}.test-only-signature`, operationKey: "handoff-operation",
    outcome: "unanchored", anchorVenueId: null, anchorSource: null,
  }, localStorage, "map-generated", T0)).toBe(true);
  await mountComposer();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-budget")?.value).toBe("standard");
  advance(1000);
  await act(async () => {
    const field = document.querySelector<HTMLSelectElement>("#plan-context-budget")!;
    field.value = "value";
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-budget")?.value).toBe("value");
  expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({ nightContext: { budget: "value" } });
  advance(2000);
  await remountComposer();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-budget")?.value).toBe("value");
  await sortAgainFromTune();
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  expect(JSON.parse(String(post[1]?.body))).toMatchObject({ context: { budget: "value" } });
});

it.each([
  { id: "area", value: "piccadilly-soho", context: { nightArea: "piccadilly-soho" } },
  { id: "time", value: "late_night", context: { daypart: "late_night" } },
  { id: "time", value: "daytime", context: { daypart: "daytime" } },
  { id: "group", value: "work", context: { partyType: "work" } },
  { id: "people", value: "6", context: { groupSize: 6 } },
  { id: "people", value: "", context: { groupSize: null } },
  { id: "budget", value: "value", context: { budget: "value" } },
  { id: "budget-limit", value: "35", context: { budgetLimitPence: 3500 } },
  { id: "budget-limit", value: "", context: { budgetLimitPence: null } },
  { id: "zero-proof", value: "cocktail", context: { drinkCategory: "cocktail", zeroProof: false } },
  { id: "zero-proof", value: "zero-proof", context: { drinkCategory: null, zeroProof: true } },
  { id: "zero-proof", value: "any", context: { drinkCategory: null, zeroProof: false } },
  { id: "stops", value: "5", context: { stopCount: 5 } },
].flatMap((choice) => [false, true].map((withIntake) => ({ ...choice, withIntake }))))(
  "restores Tune $id=$value through request and save, intake: $withIntake",
  async ({ id, value, context, withIntake }) => {
    const advance = pinClock();
    seedTuneRoute(withIntake ? "plan-generated" : "map-generated", withIntake);
    await mountComposer();
    await openTune();
    advance(1000);
    await editTuneControl(id, value);
    expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
      savedAt: "2026-11-03T12:00:01.000Z", nightContext: context,
      routeStale: true, groundingProof: null, createOperationKey: null,
    });
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({ savedAt: "2026-11-03T12:00:01.000Z" });
    advance(2000);
    await remountComposer();
    advance(3000);
    await remountComposer();
    await openTune();
    expect(document.querySelector<HTMLInputElement | HTMLSelectElement>(`#plan-context-${id}`)?.value).toBe(value);
    expect(document.querySelector("#plan-route-status")?.textContent).toBe("Recovered a route that needs refreshing before it can be locked.");
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCount).toBe(id === "stops" ? 5 : undefined);
    await sortAgainFromTune();
    const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
    expect(JSON.parse(String(post[1]?.body))).toMatchObject({ context });
    expect(reconciledGenerationContext()).toMatchObject(context);
    if (id === "stops") {
      expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("5 stops");
      expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCount).toBe(5);
    } else {
      expect(await saveRoute()).toMatchObject({ context, groundingProof: newProof });
    }
  },
);

it.each(["session", "route", "both"] as const)("handles a Tune edit when %s writes fail", async (blocked) => {
  const advance = pinClock();
  seedTuneRoute("map-generated");
  await mountComposer();
  await openTune();
  const local = blocked === "session" ? localStorage : rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY]);
  if (blocked !== "route") blockStorageWrites("sessionStorage");
  advance(1000);
  await editTuneControl("budget", "value");
  expect(document.querySelector<HTMLSelectElement>("#plan-context-budget")?.value).toBe("value");
  if (blocked === "session") {
    expect(JSON.parse(local.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
      savedAt: "2026-11-03T12:00:01.000Z", nightContext: { budget: "value" }, routeStale: true,
    });
    advance(2000);
    await remountComposer();
    await openTune();
    expect(document.querySelector<HTMLSelectElement>("#plan-context-budget")?.value).toBe("value");
  } else {
    expect(document.body.textContent).toContain("could not be saved");
    expect(JSON.parse(local.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
      savedAt: "2026-11-03T12:00:00.000Z", nightContext: { budget: "standard" },
    });
  }
  await sortAgainFromTune();
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  expect(JSON.parse(String(post[1]?.body))).toMatchObject({ context: { budget: "value" } });
});

it.each(["immediate", "reload", "legacy", "invalid-ownership"] as const)(
  "lets a new description replace unowned generated defaults after %s",
  async (mode) => {
    pinClock();
    if (mode === "legacy" || mode === "invalid-ownership") {
      seedTuneRoute("map-generated");
      const route = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
      localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify({
        ...route, routeStale: true, groundingProof: null,
        ...(mode === "invalid-ownership" ? { explicitNightContext: { daypart: "invalid", groupSize: 90, budget: "invalid", budgetLimitPence: -1 } } : {}),
      }));
      localStorage.removeItem(PLAN_ROUTE_DRAFT_V2_KEY);
      await mountComposer();
    } else {
      await generateFromDescription();
      if (mode === "reload") await remountComposer();
    }
    await openTune();
    const query = "Clapham after work for 8, cheap, under £20 each";
    await editInput("#plan-concierge-query", query);
    await sortAgainFromTune();
    const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
    const request = JSON.parse(String(post[1]?.body));
    expect(request.query).toBe(query);
    expect(reconciledGenerationContext()).toMatchObject({ daypart: "after_work", groupSize: 8, budget: "value", budgetLimitPence: 2000 });
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCount).toBeUndefined();
  },
);

it.each([
  { id: "time", value: "daytime", context: { daypart: "daytime" } },
  { id: "people", value: "", context: { groupSize: null } },
  { id: "budget", value: "treat", context: { budget: "treat" } },
  { id: "budget-limit", value: "", context: { budgetLimitPence: null } },
].flatMap((choice) => [false, true].map((reload) => ({ ...choice, reload }))))(
  "keeps explicit Tune $id=$value ahead of a new description, reload: $reload",
  async ({ id, value, context, reload }) => {
    const advance = pinClock();
    seedTuneRoute("map-generated");
    await mountComposer();
    await openTune();
    advance(1000);
    await editTuneControl(id, value);
    expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({ explicitNightContext: context });
    if (reload) {
      advance(2000);
      await remountComposer();
      await openTune();
    }
    await editInput("#plan-concierge-query", "Clapham after work for 8, cheap, under £20 each");
    await sortAgainFromTune();
    expect(reconciledGenerationContext()).toMatchObject(context);
  },
);

it("gives a fresh confirmed URL Ask priority over recovered Tune authority", async () => {
  const advance = pinClock();
  seedTuneRoute("map-generated");
  await mountComposer();
  await openTune();
  advance(1000);
  await editTuneControl("budget", "value");
  const query = "Clapham tonight, a treat night";
  window.history.replaceState({}, "", `/plan?query=${encodeURIComponent(query)}`);
  advance(2000);
  await remountComposer();
  await startNewRequest();
  await openTune();
  expect(document.querySelector<HTMLInputElement>("#plan-concierge-query")?.value).toBe(query);
  await sortAgainFromTune();
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  const request = JSON.parse(String(post[1]?.body));
  expect(request.query).toBe(query);
  const parsed = parsePlanGenerationIntake(request.intake, new Date(T0 + 2000));
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.message);
  expect(reconcilePlanContext(query, request.context, parsed.value, new Date(T0 + 2000)).context.budget).toBe("treat");
});

it.each([
  { id: "area", value: "piccadilly-soho" },
  { id: "time", value: "daytime" },
  { id: "time", value: "get_home" },
  { id: "group", value: "solo" },
  { id: "people", value: "6" },
  { id: "people", value: "" },
  { id: "budget", value: "value" },
  { id: "budget-limit", value: "35" },
  { id: "budget-limit", value: "" },
  { id: "zero-proof", value: "cocktail" },
  { id: "zero-proof", value: "zero-proof" },
  { id: "stops", value: "5" },
].flatMap((choice) => (["url", "session"] as const).map((channel) => ({ ...choice, channel }))))(
  "replaces earlier Tune $id=$value with a fresh $channel Ask",
  async ({ id, value, channel }) => {
    const advance = pinClock();
    seedTuneRoute("plan-generated", true);
    await mountComposer();
    await openTune();
    advance(1000);
    await editTuneControl(id, value);
    advance(2000);
    const query = "Two pubs in Clapham after work for 8 colleagues, a treat night, beer, under £20 each";
    await confirmFreshAsk(channel, query);
    expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ conciergeQuery: query, requestedStopCount: 2 });
    expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers).toMatchObject({
      area: channel === "url" ? "clapham" : null, timeWindow: null, exactStartIso: null, groupSize: null,
      budget: null, budgetLimitPence: null, accessibilityNeeds: [], stopCount: 2,
    });
    expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
      savedAt: channel === "url" ? "2026-11-03T12:00:02.000Z" : "2026-11-03T12:00:01.000Z",
    });
    if (channel === "url") {
      expect(fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate"))).toHaveLength(1);
      expect(reconciledGenerationContext()).toMatchObject({
        nightArea: "clapham", daypart: "after_work", partyType: "work", groupSize: 8,
        budget: "treat", budgetLimitPence: 2000, drinkCategory: "beer", zeroProof: false, stopCount: 2,
      });
    }
    await openTune();
    expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("2");
    await sortAgainFromTune();
    expect(reconciledGenerationContext()).toMatchObject({
      nightArea: "clapham", daypart: "after_work", partyType: "work", groupSize: 8,
      budget: "treat", budgetLimitPence: 2000, drinkCategory: "beer", zeroProof: false, stopCount: 2,
    });
  },
);

it.each(["url", "session"] as const)("keeps UNKNOWN intent and subsequent Tune authority after a fresh %s Ask", async (channel) => {
  const advance = pinClock();
  seedTuneRoute("map-generated");
  await mountComposer();
  await openTune();
  advance(1000);
  await editTuneControl("stops", "5");
  await editTuneControl("budget", "value");
  advance(2000);
  await confirmFreshAsk(channel, "Clapham tonight, a treat night");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCount).toBeUndefined();
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.stopCount).toBeUndefined();
  await openTune();
  advance(3000);
  await editTuneControl("budget", "standard");
  await sortAgainFromTune();
  expect(reconciledGenerationContext()).toMatchObject({ budget: "standard", stopCount: 3 });
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCount).toBeUndefined();
});

it.each(["existing", "url", "session"] as const)("uses only the owning request's area fallback for %s", async (channel) => {
  pinClock();
  seedTuneRoute("map-generated");
  await mountComposer();
  if (channel !== "existing") await confirmFreshAsk(channel, "A treat night");
  await openTune();
  if (channel === "existing") await editInput("#plan-concierge-query", "A treat night");
  await sortAgainFromTune();
  expect(reconciledGenerationContext()).toMatchObject({
    nightArea: channel === "existing" ? "clapham" : null, budget: "treat",
  });
});

it("does not promote generated drink and group defaults over a new description", async () => {
  pinClock();
  await generateFromDescription();
  await openTune();
  await editInput("#plan-concierge-query", "Clapham tonight, alcohol-free, with work colleagues");
  await sortAgainFromTune();
  expect(reconciledGenerationContext()).toMatchObject({ zeroProof: true, partyType: "work" });
});

it("clears recovered authority before the first automatic URL Ask generation", async () => {
  const advance = pinClock();
  seedTuneRoute("map-generated");
  await mountComposer();
  await openTune();
  advance(1000);
  await editTuneControl("budget", "value");
  fetchMock.mockClear();
  const query = "Clapham tonight, a treat night";
  window.history.replaceState({}, "", `/plan?query=${encodeURIComponent(query)}`);
  advance(2000);
  await remountComposer();
  await startNewRequest();
  await vi.waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/api/plans/generate"))).toBe(true));
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate"))[0]!;
  const request = JSON.parse(String(post[1]?.body));
  expect(request.query).toBe(query);
  const parsed = parsePlanGenerationIntake(request.intake, new Date(T0 + 2000));
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.message);
  expect(reconcilePlanContext(query, request.context, parsed.value, new Date(T0 + 2000)).context.budget).toBe("treat");
});

it("sends a valid time window when Tune changes an earlier exact evening to Late", async () => {
  pinClock();
  seedStaleRoute();
  await mountComposer();
  await openTune();
  await editTuneControl("time", "late_night");
  await sortAgainFromTune();
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  const request = JSON.parse(String(post[1]?.body));
  expect(request.intake.timeWindow.id).toBe("late");
  const parsed = parsePlanGenerationIntake(request.intake, new Date(T0));
  expect(parsed).toMatchObject({ ok: true });
  if (!parsed.ok) throw new Error(parsed.message);
  expect(reconcilePlanContext(request.query ?? "", request.context, parsed.value, new Date(T0)).context.daypart).toBe("late_night");
});

it.each(TIME_EDITS.flatMap((edit) => (edit.window ? ["none", "session", "route"] as const : ["none", "session"] as const)
  .map((blocked) => ({ ...edit, blocked }))))(
  "keeps $from $input coherent with Tune $daypart when $blocked writes fail",
  async ({ from, input, daypart, window, output, blocked }) => {
    const advance = pinClock();
    seedTimedRoute(from, input);
    generateWithServerContext();
    await mountComposer();
    await openTune();
    if (blocked === "session") blockStorageWrites("sessionStorage");
    if (blocked === "route") rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]);
    advance(1000);
    await editTuneControl("time", daypart);
    expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).toBe(output);
    expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers).toMatchObject({
      timeWindow: window, exactStartIso: window ? `${output}:00.000Z` : null,
    });
    if (blocked === "route") expect(document.body.textContent).toContain("could not be saved");
    advance(2000);
    await remountComposer();
    const restoredStart = blocked === "session" && !window ? "2026-11-03T18:00" : output;
    expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).toBe(restoredStart);
    await openTune();
    await editInput("#plan-concierge-query", "Clapham tonight");
    await sortAgainFromTune();
    const post = fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/plans/generate")).at(-1)!;
    const request = JSON.parse(String(post[1]?.body));
    expect(request.intake.timeWindow).toEqual(window ? {
      id: window, start: window === "late" ? "22:00" : "19:00", end: window === "late" ? null : "23:00",
      exactStartIso: `${output}:00.000Z`,
    } : null);
    expect(reconciledGenerationContext()).toMatchObject({ daypart });
    expect(await saveRoute()).toMatchObject({ startTime: `${restoredStart}:00.000Z`, context: { daypart } });
  },
);

it("retains a coherent Tune time in memory when both stores fail", async () => {
  pinClock();
  seedTimedRoute("evening", START);
  await mountComposer();
  await openTune();
  const local = blockStorageWrites("localStorage");
  blockStorageWrites("sessionStorage");
  await editTuneControl("time", "late_night");
  expect(document.body.textContent).toContain("could not be saved");
  expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).toBe("2026-11-03T22:00");
  expect(readPlanIntakeDraftWithMetadata(local)?.draft.answers.exactStartIso).toBe("2026-11-03T19:00:00.000Z");
  await sortAgainFromTune();
  expect(reconciledGenerationContext()).toMatchObject({ daypart: "late_night" });
});
