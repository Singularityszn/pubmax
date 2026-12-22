// @vitest-environment jsdom

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { expect, it, vi } from "vitest";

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
// The composer loads the budget ledger on demand. Held loaded, it shows as soon as the route settles.
import "@/components/plan/PlanBudgetLedger";
import { settlePlanComposer as settle } from "./helpers/planComposerHarness";
import { PLAN_INTAKE_STORAGE_KEY, readPlanIntakeDraftWithMetadata, writePlanIntakeDraft } from "@/lib/planIntake";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { rememberPlanHostName } from "@/lib/planHostName";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, readPlanRouteDraftEnvelope, reconcilePlanRouteDrafts } from "@/lib/planRouteDraft";
import { inferNightContext } from "@/lib/nightPlanning";
import { acceptMapVenue } from "@/lib/mapAcceptance";
import { transferGeneratedRouteToDraft } from "@/lib/mapRouteTransfer";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { readPlanningIntent } from "@/lib/planningIntent";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";
import { registerPlanSaveSuite, CLEAR_REQUEST, CLIENT_PROOF_LIFETIME, GENERATED, START, T0, acceptanceRecords, action, attemptRouteSave, blockStorageWrites, clientProof, createdAcceptedPlan, editInput, expectExpiredCorrelatedPreview, expectNoRouteSave, expectRequestField, fetchMock, generateFromDescription, generatedProofFixture, lockButton, mountComposer, openTune, pinClock, reconciledGenerationContext, rejectRouteWrites, rejectSessionRecordWrites, remountComposer, saveRoute, seedLaterMapAcceptance, sortAgainFromTune } from "./helpers/planRequestSaveHarness";

registerPlanSaveSuite(authSeedFixture);

it.each(["expired legacy proof", "expired V2 proof", "invalid legacy record"] as const)(
  "keeps a local-only route as a preview after $0",
  async (condition) => {
    const advance = pinClock();
    rememberPlanHostName(localStorage, "Captain");
    const session = blockStorageWrites("sessionStorage");
    const legacy = condition !== "expired V2 proof";
    if (legacy) rejectRouteWrites([PLAN_ROUTE_DRAFT_V2_KEY]);
    const query = legacy ? "Three pubs in Clapham tonight" : "Three pubs in Clapham tonight under £20 each";
    const generated = {
      ...generatedProofFixture(3),
      inferredContext: { ...inferNightContext(query).context, stopCount: 3 as const },
    };
    fetchMock.mockImplementation(async (input) => Response.json(
      String(input).includes("/api/plans/generate") ? generated : [],
    ));
    await generateFromDescription(query);
    if (!legacy) {
      expect(reconciledGenerationContext()).toMatchObject({ nightArea: "clapham", stopCount: 3, budgetLimitPence: 2000 });
      expect(transferGeneratedRouteToDraft({
        ...generated, outcome: "route", anchorVenueId: "venue-a", anchorSource: "near",
      }, localStorage, "map-generated", T0)).toBe(true);
      expect(readPlanRouteDraftEnvelope(localStorage)?.value.nightContext).toMatchObject({
        budgetLimitPence: 2000, zeroProof: false,
      });
    }
    const savedAt = new Date(T0).toISOString();
    const rawRoute = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!;
    const rawV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
    const rawIntake = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
    expect(reconcilePlanRouteDrafts(rawV2, rawRoute, T0 + CLIENT_PROOF_LIFETIME)).toMatchObject({
      conflicting: false, envelope: {
        legacy, savedAt, value: { groundingProof: generated.groundingProof, routeStale: false },
      },
    });
    expect(readPlanIntakeDraftWithMetadata(localStorage)?.routeReference).toEqual({
      savedAt, operationKey: generated.operationKey,
    });

    advance(CLIENT_PROOF_LIFETIME);
    await remountComposer();
    expect(document.querySelector("#plan-route-stale-title")).toBeNull();
    expect(lockButton().getAttribute("aria-disabled")).toBeNull();
    if (!legacy) {
      expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("Pub A");
      // The fixture pubs have no known pint serving, so the title omits
      // "one pint a stop" (PlanBudgetLedger, allPintServingsKnown).
      await vi.waitFor(() => expect(document.querySelector("#plan-budget-ledger-title")?.textContent)
        .toBe("Your £20.00 crawl"));
    }

    let savedRoute = rawRoute;
    if (condition === "invalid legacy record") {
      savedRoute = JSON.stringify({ ...JSON.parse(rawRoute), routeRevision: -1 });
      localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, savedRoute);
      expect(reconcilePlanRouteDrafts(null, savedRoute).envelope).toBeNull();
    } else {
      advance(CLIENT_PROOF_LIFETIME + 1);
      expect(readPlanRouteDraftEnvelope(localStorage)?.value).toMatchObject({
        groundingProof: null, operationKey: generated.operationKey, routeStale: true,
      });
    }
    await remountComposer();
    await expectExpiredCorrelatedPreview();
    expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
    expect(document.querySelector(".planBudgetLedger")).toBeNull();
    expect(action("Regenerate route").disabled).toBe(false);
    await attemptRouteSave();
    expect(document.body.textContent).toContain("Refresh the route before locking it in. Your previous preview is still safe.");
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(savedRoute);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(rawV2);
    expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(rawIntake);
    expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();

    if (condition === "invalid legacy record") return;
    const originalTitle = document.querySelector<HTMLInputElement>("#plan-title")?.value;
    advance(CLIENT_PROOF_LIFETIME + 1000);
    await editInput("#plan-title", "Our unsaved title");
    expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Our unsaved title");
    expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(rawRoute);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(rawV2);
    expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(rawIntake);
    expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();

    await remountComposer();
    await expectExpiredCorrelatedPreview();
    expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe(originalTitle);
    vi.stubGlobal("sessionStorage", session);
    const editedAt = T0 + CLIENT_PROOF_LIFETIME + 2000;
    advance(editedAt - T0);
    await editInput("#plan-title", "Our saved title");
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      savedAt: new Date(editedAt).toISOString(), draft: {
        title: "Our saved title", requestedStopCount: 3, requestedStopCountSource: "text",
        routeReference: { savedAt, operationKey: generated.operationKey },
      },
    });
    expect(document.body.textContent).not.toContain("Your plan details could not be saved on this device");
    await remountComposer();
    await expectExpiredCorrelatedPreview();
    expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Our saved title");
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(rawRoute);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(rawV2);
    expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(rawIntake);
    expectNoRouteSave();
  },
);

it.each(["v1", "v2"] as const)("strips expired checks from an already-stale %s route", async (format) => {
  const advance = pinClock();
  blockStorageWrites("sessionStorage");
  rejectRouteWrites([PLAN_INTAKE_STORAGE_KEY, ...(format === "v1" ? [PLAN_ROUTE_DRAFT_V2_KEY] : [])]);
  const generated = {
    ...generatedProofFixture(3),
    stops: [
      { venueId: "venue-a", venueName: "Pub A" },
      { venueId: "venue-b", venueName: "Pub B", walkingMinutesFromPrevious: 7, walkFromVenueId: "venue-a",
        operationalEvidence: { transportBasis: "openrouteservice foot-walking route duration" }, alternatives: [{ venueId: "venue-d", venueName: "Pub D" }] },
      { venueId: "venue-c", venueName: "Pub C" },
    ],
    inferredContext: { ...GENERATED.inferredContext, stopCount: 3, budgetLimitPence: 2000 },
    routeRevision: 9,
  };
  fetchMock.mockImplementation(async (input) => Response.json(
    String(input).includes("/api/plans/generate") ? generated : [],
  ));
  await generateFromDescription("Three pubs in Clapham tonight under £20 each");
  advance(1000);
  await editInput("#plan-time", "2026-11-03T20:00");
  const route = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
  expect(route).toMatchObject({ routeStale: true, groundingProof: generated.groundingProof, routeRevision: 9 });
  expect(document.querySelector(".planStop__walkLabel")?.textContent).toContain("7");
  expect(document.querySelector("[title='1 other pubs']")).not.toBeNull();
  const originalRecords = acceptanceRecords();
  advance(CLIENT_PROOF_LIFETIME + 1);
  await remountComposer();
  expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent))
    .toEqual(["Pub A", "Pub B", "Pub C"]);
  await vi.waitFor(() => expect(document.querySelector("#plan-route-stale-title")).not.toBeNull());
  expect(lockButton().getAttribute("aria-disabled")).toBe("true");
  expect(document.querySelector(".planStop__walkLabel")).toBeNull();
  expect(document.querySelector(".planBudgetLedger")).toBeNull();
  expect(document.querySelector("[title='1 other pubs']")).toBeNull();
  expect(document.querySelector(".planComposer__previewLabel")?.textContent).toBe("Preview");
  expect(acceptanceRecords()).toEqual(originalRecords);
});

it.each(["v1", "v2"] as const)("does not restore the accepted pub from an expired %s route without intake", async (format) => {
  const advance = pinClock();
  rememberPlanHostName(localStorage, "Captain");
  blockStorageWrites("sessionStorage");
  const legacy = format === "v1";
  if (legacy) rejectRouteWrites([PLAN_ROUTE_DRAFT_V2_KEY]);
  const generated = generatedProofFixture(3);
  expect(transferGeneratedRouteToDraft({
    ...generated, outcome: "route", anchorVenueId: "venue-a", anchorSource: "near",
    inferredContext: { ...generated.inferredContext, budgetLimitPence: 2000 },
  }, localStorage, "map-generated", T0)).toBe(!legacy);
  const rawRoute = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
  const rawV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBeNull();
  expect(readPlanRouteDraftEnvelope(localStorage)).toMatchObject({
    legacy, value: { anchorVenueId: "venue-a", groundingProof: generated.groundingProof },
  });
  await mountComposer();
  expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("Pub A");
  expect(document.querySelector(".planBudgetLedger")).not.toBeNull();

  advance(CLIENT_PROOF_LIFETIME + 1);
  await remountComposer();
  await expectExpiredCorrelatedPreview();
  expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
  expect(document.querySelector(".planBudgetLedger")).toBeNull();
  await attemptRouteSave();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(rawRoute);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(rawV2);
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBeNull();
});

it("keeps historical V1 drink inputs through an expired preview title save and refresh", async () => {
  const advance = pinClock();
  const session = blockStorageWrites("sessionStorage");
  rejectRouteWrites([PLAN_ROUTE_DRAFT_V2_KEY]);
  rememberPlanHostName(localStorage, "Captain");
  const generated = generatedProofFixture(3);
  fetchMock.mockImplementation(async (input) => Response.json(
    String(input).includes("/api/plans/generate") ? generated : [],
  ));
  await generateFromDescription("Three pubs in Clapham tonight");
  const intake = readPlanIntakeDraftWithMetadata(localStorage)!;
  expect(intake.routeReference).toEqual({ savedAt: new Date(T0).toISOString(), operationKey: generated.operationKey });
  expect(writePlanIntakeDraft(intake.draft, localStorage, T0, intake.routeReference)).toBe(true);
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.explicitNightContext).toBeUndefined();
  const intakeBytes = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
  const route = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
  const explicitNightContext = { zeroProof: true, drinkCategory: null };
  const routeBytes = JSON.stringify({
    ...route, explicitNightContext, nightContext: { ...route.nightContext, ...explicitNightContext },
  });
  localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, routeBytes);

  advance(CLIENT_PROOF_LIFETIME + 1);
  await remountComposer();
  await expectExpiredCorrelatedPreview();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-zero-proof")?.value).toBe("zero-proof");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await editInput("#plan-title", "Our unsaved title");
  expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeBytes);
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intakeBytes);
  expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();

  vi.stubGlobal("sessionStorage", session);
  const replacement = JSON.stringify({ ...JSON.parse(routeBytes), explicitNightContext: { zeroProof: false, drinkCategory: "wine" } });
  localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, replacement);
  await editInput("#plan-title", "Do not certify the earlier inputs");
  expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
  expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(replacement);
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intakeBytes);

  localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, routeBytes);
  await remountComposer();
  const editedAt = T0 + CLIENT_PROOF_LIFETIME + 2000;
  advance(editedAt - T0);
  await editInput("#plan-title", "Our saved alcohol-free night");
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: new Date(editedAt).toISOString(), draft: {
      title: "Our saved alcohol-free night", conciergeQuery: "", explicitNightContext, routeReference: intake.routeReference,
    },
  });
  expect(document.body.textContent).not.toContain("Your plan details could not be saved on this device");
  await remountComposer();
  await expectExpiredCorrelatedPreview();
  expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Our saved alcohol-free night");
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeBytes);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBeNull();
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intakeBytes);

  fetchMock.mockImplementation(async (input) => String(input).includes("/api/plans/generate")
    ? Response.json({}, { status: 503 }) : Response.json([]));
  await act(async () => action("Regenerate route").click());
  await settle();
  const generations = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate"));
  expect(generations).toHaveLength(2);
  expect(JSON.parse(String(generations[1]![1]?.body))).not.toHaveProperty("query");
  expect(reconciledGenerationContext()).toMatchObject({
    nightArea: "clapham", stopCount: 3, zeroProof: true, drinkCategory: null,
  });
  expectNoRouteSave();
});

it.each([
  ["v1", "fresh"], ["v1", "expired"], ["v1", "malformed"], ["v2", "fresh"],
] as const)("announces held-pub Release and locks the stops with a %s %s recovered proof", async (format, proofState) => {
  const advance = pinClock();
  sessionStorage.setItem(PLANNING_INTENT_STORAGE_KEY, JSON.stringify({
    version: 1, source: "near", cityId: "manchester", acceptedVenueId: "venue-a",
    acceptedArea: { kind: "night-patch", id: "clapham" },
    startsAt: new Date(T0 + 3_600_000).toISOString(),
    displayEvidence: { kind: "directory", observedAt: null },
    acceptedAt: new Date(T0).toISOString(), expiresAt: new Date(T0 + 7_200_000).toISOString(),
  }));
  const proof = proofState === "malformed" ? "signed-proof"
    : `${btoa(JSON.stringify({ v: 1, expiresAt: T0 + (proofState === "expired" ? -1 : CLIENT_PROOF_LIFETIME) }))}.fixture`;
  localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify({
    ...(proofState === "fresh" ? { savedAt: new Date(T0 + 1000).toISOString() } : {}),
    stops: generatedProofFixture(3).stops.map((stop, index) => ({ key: index + 1, ...stop, alternatives: [] })),
    nightContext: null, routeRevision: 1, routeStale: false,
    groundingProof: proof, createOperationKey: "operation-key",
    planAnchor: { venueId: "venue-a", source: "near", outcome: "route" },
  }));
  if (format === "v2") {
    localStorage.setItem(PLAN_ROUTE_DRAFT_V2_KEY, JSON.stringify({
      storageVersion: 2, origin: "plan-generated",
      savedAt: new Date(T0 + 1000).toISOString(), expiresAt: new Date(T0 + 1000 + 86_400_000).toISOString(),
      anchorVenueId: "venue-a", anchorSource: "near", outcome: "route",
      stops: generatedProofFixture(3).stops.map((stop, index) => ({ key: index + 1, ...stop, alternatives: [] })),
      alternatives: [], nightContext: null, routeTotals: null, transportBasis: null,
      planningConfidence: null, warnings: [], groundingProof: proof, operationKey: "operation-key",
      routeRevision: 1, routeStale: false,
    }));
    localStorage.removeItem(PLAN_ROUTE_DRAFT_KEY);
  }
  advance(1000);
  expect(readPlanRouteDraftEnvelope(localStorage)?.storageVersion).toBe(format === "v2" ? 2 : 1);
  await mountComposer();
  if (proofState !== "fresh") {
    expect(lockButton().getAttribute("aria-disabled")).toBe("true");
    await vi.waitFor(() => expect(document.querySelector("#plan-route-stale-title")?.textContent).toBe("This route needs a refresh"));
  }
  await act(async () => action("Release this pub").click());
  await settle();
  expect(document.querySelector("#plan-route-status")?.textContent)
    .toBe("Released Pub A. Stop 1 is yours to change.");
  expect(document.activeElement?.id).toBe("plan-route-status");
  expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
  expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
  const releasedRoute = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
  expect(releasedRoute.planAnchor ?? null).toBeNull();
  expect(releasedRoute.groundingProof).toBeNull();
  expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)!)).toMatchObject({
    anchorVenueId: null, anchorSource: null, outcome: "unanchored", groundingProof: null,
  });
  expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent))
    .toEqual(["Pub A", "Pub B", "Pub C"]);
  await editInput("#plan-time", START);
  expect(lockButton().getAttribute("aria-disabled")).toBeNull();
  const body = await saveRoute();
  expect(body.cityId).toBe("manchester");
  expect(body).not.toHaveProperty("anchor");
  expect(body).not.toHaveProperty("groundingProof");
  expect(body.stops).toHaveLength(3);
});

it.each(["v1", "v2"] as const)("keeps the later Map request and release separate from the expired %s route", async (format) => {
  const { advance, routeV1, routeV2, intake } = await seedLaterMapAcceptance(format);
  const legacy = format === "v1";
  const expectLocalBytes = () => {
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);
    expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intake);
  };
  const expectEditablePub = () => {
    expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(["New Pub"]);
    expect(document.querySelector('[data-result="true"]')).toBeNull();
    expect(document.body.textContent).not.toContain("Pub A");
    expectLocalBytes();
  };
  for (let visit = 0; visit < 2; visit += 1) {
    await remountComposer();
    await vi.waitFor(() => expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("New Pub"));
    expectRequestField("#plan-concierge-query", "", "Make a plan");
    expectEditablePub();
    expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBeNull();
    expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBeNull();
  }

  if (legacy) rejectSessionRecordWrites([PLAN_DRAFT_V2_KEY]);
  const edits = [
    { selector: "#plan-title", key: "title", value: "Our later Map night", offset: 2000 },
  ];
  for (const { selector, key, value, offset } of edits) {
    advance(CLIENT_PROOF_LIFETIME + offset);
    await editInput(selector, value);
    const savedAt = legacy ? null : new Date(Date.now()).toISOString();
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      legacy, savedAt, draft: { [key]: value, provisionalStop: true, acceptedAnchor: { venueId: "venue-new", source: "map-search" } },
    });
    expect(document.body.textContent).not.toContain("could not be saved");
    await remountComposer();
    expect(document.querySelector<HTMLInputElement>(selector)?.value).toBe(value);
    expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("New Pub");
    expect(document.querySelector("#plan-route-stale-title")).toBeNull();
    expectEditablePub();
    expect(readPlanDraftEnvelope(sessionStorage)?.savedAt).toBe(savedAt);
  }

  advance(CLIENT_PROOF_LIFETIME + 4000);
  await act(async () => action("Release this pub").click());
  await settle();
  expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
  expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
  expectEditablePub();
  const released = readPlanDraftEnvelope(sessionStorage);
  expect(released).toMatchObject({
    legacy, savedAt: legacy ? null : new Date(Date.now()).toISOString(), draft: {
      title: "Our later Map night", routeReference: null, provisionalStop: true,
      stops: [{ venueId: "venue-new", venueName: "New Pub" }],
    },
  });
  expect(released?.draft.acceptedAnchor).toBeUndefined();
  await remountComposer();
  expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
  expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Our later Map night");
  expect(document.body.textContent).toContain("Shown on the invite as @Captain");
  expectEditablePub();
  expect(lockButton().getAttribute("aria-disabled")).toBe("true");
  advance(CLIENT_PROOF_LIFETIME + 5000);
  await editInput("#plan-title", "Our released pub night");
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: legacy ? null : new Date(Date.now()).toISOString(),
    draft: { title: "Our released pub night", provisionalStop: true, routeReference: null },
  });
  expect(document.body.textContent).not.toContain("could not be saved");
  await remountComposer();
  expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Our released pub night");
  expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
  expectEditablePub();
  expect(lockButton().getAttribute("aria-disabled")).toBe("true");
  await attemptRouteSave();
  expectNoRouteSave();
});

it.each(["same form", "remount"] as const)(
  "refuses to save over a later Session replacement after a valid Release and %s",
  async (visit) => {
    const { advance, intake } = await seedLaterMapAcceptance("v2");
    await remountComposer();
    advance(CLIENT_PROOF_LIFETIME + 2000);
    await editInput("#plan-title", "Our accepted night");
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.acceptedAnchor?.venueId).toBe("venue-new");
    await act(async () => action("Release this pub").click());
    await settle();
    expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
    expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
    expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
      provisionalStop: true, routeReference: null, stops: [{ venueId: "venue-new" }],
    });
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.acceptedAnchor).toBeUndefined();
    if (visit === "remount") await remountComposer();

    advance(CLIENT_PROOF_LIFETIME + 3000);
    await editInput("#plan-title", "Our released night");
    advance(CLIENT_PROOF_LIFETIME + 4000);
    await editInput("#plan-title", "Our released host");
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      savedAt: new Date(Date.now()).toISOString(),
      draft: { title: "Our released host", provisionalStop: true },
    });
    expect(document.body.textContent).not.toContain("could not be saved");

    advance(CLIENT_PROOF_LIFETIME + 5000);
    const now = Date.now();
    expect(writePlanDraftEnvelope({
      ...CLEAR_REQUEST, title: "Another saved draft", creatorName: "Another host",
      stops: [{ key: 1, venueId: "venue-foreign", venueName: "Foreign Pub" }],
    }, "manual", sessionStorage, now)).toMatchObject({ v1: true, v2: true });
    expect(transferGeneratedRouteToDraft({
      ...generatedProofFixture(3), operationKey: "route-after-valid-release",
      groundingProof: `${btoa(JSON.stringify({ v: 1, expiresAt: now + CLIENT_PROOF_LIFETIME }))}.client-fixture`,
      outcome: "route", anchorVenueId: "venue-a", anchorSource: "near",
    }, localStorage, "map-generated", now)).toBe(true);
    const planV1 = sessionStorage.getItem(PLAN_DRAFT_KEY);
    const planV2 = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
    const routeV1 = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
    const routeV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
    const expectForeignBytes = () => {
      expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(planV1);
      expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(planV2);
      expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
      expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);
      expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intake);
    };

    expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
    await editInput("#plan-title", "Unsaved title from the old form");
    expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Unsaved title from the old form");
    expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
    expectForeignBytes();

    expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-foreign" }).accepted).toBe(true);
    const foreign = readPlanningIntent({ storage: sessionStorage });
    expect(foreign?.acceptedVenueId).toBe("venue-foreign");
    await editInput("#plan-title", "Unsaved host from the old form");
    expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Unsaved host from the old form");
    expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
    expectForeignBytes();
    expect(readPlanningIntent({ storage: sessionStorage })).toEqual(foreign);
    expectNoRouteSave();
  },
);

it.each(["v1", "v2"] as const)("keeps the accepted request after the hidden Local %s route is cleared", async (format) => {
  const { advance, intake } = await seedLaterMapAcceptance(format);
  await remountComposer();
  if (format === "v1") rejectSessionRecordWrites([PLAN_DRAFT_V2_KEY]);
  advance(CLIENT_PROOF_LIFETIME + 2000);
  await editInput("#plan-title", "Our accepted pub night");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
    provisionalStop: true, acceptedAnchor: { venueId: "venue-new" },
  });
  const planV1 = sessionStorage.getItem(PLAN_DRAFT_KEY);
  const planV2 = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
  localStorage.removeItem(PLAN_ROUTE_DRAFT_KEY);
  localStorage.removeItem(PLAN_ROUTE_DRAFT_V2_KEY);
  await remountComposer();
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(planV1);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(planV2);
  expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("New Pub");
  expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(["New Pub"]);
  expect(document.querySelector('[data-result="true"]')).toBeNull();
  advance(CLIENT_PROOF_LIFETIME + 3000);
  await editInput("#plan-title", "Our accepted host");
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: format === "v1" ? null : new Date(Date.now()).toISOString(),
    draft: {
      title: "Our accepted host",
      provisionalStop: true, acceptedAnchor: { venueId: "venue-new" },
    },
  });
  expect(document.body.textContent).not.toContain("could not be saved");
  await remountComposer();
  expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("New Pub");
  expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Our accepted host");
  expect(lockButton().getAttribute("aria-disabled")).toBeNull();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBeNull();
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intake);
  expectNoRouteSave();
});

it("restores a V2-only accepted provisional pub over the older Local route", async () => {
  const { advance, routeV1, routeV2, intake } = await seedLaterMapAcceptance("v2");
  await remountComposer();
  rejectSessionRecordWrites([PLAN_DRAFT_KEY]);
  const edits = [
    { selector: "#plan-title", key: "title", value: "Our V2-only pub night", offset: 2000 },
  ];
  for (const { selector, key, value, offset } of edits) {
    advance(CLIENT_PROOF_LIFETIME + offset);
    await editInput(selector, value);
    const savedAt = new Date(Date.now()).toISOString();
    expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBeNull();
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      legacy: false, savedAt,
      draft: { [key]: value, provisionalSavedAt: savedAt, acceptedAnchor: { venueId: "venue-new" } },
    });
    expect(document.body.textContent).not.toContain("could not be saved");
    const planV2 = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
    await remountComposer();
    expect(document.querySelector<HTMLInputElement>(selector)?.value).toBe(value);
    expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("New Pub");
    expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(["New Pub"]);
    expect(document.querySelector('[data-result="true"]')).toBeNull();
    expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBeNull();
    expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(planV2);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);
    expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intake);
  }
  expectNoRouteSave();
});

it("does not release foreign route, Plan or intent records through the older visible acceptance", async () => {
  const { advance, intake } = await seedLaterMapAcceptance("v2");
  await remountComposer();
  expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("New Pub");
  advance(CLIENT_PROOF_LIFETIME + 2000);
  const now = Date.now();
  expect(transferGeneratedRouteToDraft({
    ...generatedProofFixture(3), operationKey: "foreign-route",
    groundingProof: `${btoa(JSON.stringify({ v: 1, expiresAt: now + CLIENT_PROOF_LIFETIME }))}.foreign-client-fixture`,
    outcome: "route", anchorVenueId: "venue-a", anchorSource: "near",
  }, localStorage, "map-generated", now)).toBe(true);
  const routeV1 = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
  const routeV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
  advance(CLIENT_PROOF_LIFETIME + 3000);
  await editInput("#plan-title", "Do not save over the new Local route");
  expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
  expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);

  expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-foreign" }).accepted).toBe(true);
  const foreign = readPlanningIntent({ storage: sessionStorage })!;
  expect(writePlanDraftEnvelope({
    ...CLEAR_REQUEST, title: "Foreign saved request",
    stops: [{ key: 1, venueId: foreign.acceptedVenueId, venueName: "Foreign Pub" }],
    acceptedAnchor: {
      venueId: foreign.acceptedVenueId, source: foreign.source, cityId: foreign.cityId,
      acceptedArea: foreign.acceptedArea, startsAt: foreign.startsAt, expiresAt: foreign.expiresAt,
    },
  }, "planning-intent", sessionStorage).v2).toBe(true);
  const planV1 = sessionStorage.getItem(PLAN_DRAFT_KEY);
  const planV2 = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);

  await editInput("#plan-title", "Do not replace the foreign title");
  expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(planV1);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(planV2);

  await act(async () => action("Release this pub").click());
  await settle();
  expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intake);
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(planV1);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(planV2);
  expect(readPlanningIntent({ storage: sessionStorage })).toEqual(foreign);

  advance(CLIENT_PROOF_LIFETIME + 4000);
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent === "Add more pubs")?.click(); });
  await act(async () => action("Add another stop").click());
  await settle();
  expect(document.querySelector('button[aria-label="Remove stop 2"]')).not.toBeNull();
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(planV1);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(planV2);
  await editInput("#plan-title", "Do not replace the foreign host after release");
  expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Do not replace the foreign host after release");
  expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intake);
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(planV1);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(planV2);
  expect(readPlanningIntent({ storage: sessionStorage })).toEqual(foreign);
  expectNoRouteSave();
});

it.each((["v1", "v2"] as const).flatMap((format) =>
  (["Release", "Lock", "generate"] as const).flatMap((actionName) =>
    (["original", "later"] as const).map((acceptance) => ({ format, actionName, acceptance })))))(
  "protects the $acceptance Local-only $format acceptance during save and $actionName after reload",
  async ({ format, actionName, acceptance }) => {
    const { advance } = await seedLaterMapAcceptance(format);
    const accepted = readPlanningIntent({ storage: sessionStorage })!;
    sessionStorage.removeItem(PLAN_DRAFT_KEY);
    sessionStorage.removeItem(PLAN_DRAFT_V2_KEY);
    const writableSession = sessionStorage;
    rejectSessionRecordWrites([PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY]);
    sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query: "Three pubs in Clapham tonight" }));
    await remountComposer();
    const generated = {
      ...generatedProofFixture(3), operationKey: "local-only-acceptance",
      groundingProof: clientProof("local-only-acceptance"), anchored: true, grounded: true,
      outcome: "route", anchorVenueId: "venue-new", anchorSource: "map-search",
      stops: [{ venueId: "venue-new", venueName: "New Pub" }, ...generatedProofFixture(3).stops.slice(1)],
    };
    fetchMock.mockImplementation(async (input) => Response.json(
      String(input).includes("/api/plans/generate") ? generated : [{ id: "venue-new", name: "New Pub" }],
    ));
    advance(CLIENT_PROOF_LIFETIME + 2000);
    await act(async () => action("Make a plan").click());
    await settle();
    expect(readPlanDraftEnvelope(writableSession)).toBeNull();
    expect(readPlanRouteDraftEnvelope(localStorage)?.value.operationKey).toBe(generated.operationKey);
    advance(CLIENT_PROOF_LIFETIME + 2500);
    if (acceptance === "later") {
      expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-new" }).accepted).toBe(true);
      expect(readPlanningIntent()?.startsAt).toBe(accepted.startsAt);
      expect(readPlanningIntent()?.expiresAt).not.toBe(accepted.expiresAt);
    }
    const heldRecords = acceptanceRecords();
    await remountComposer();
    expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("New Pub");
    vi.stubGlobal("sessionStorage", writableSession);
    advance(CLIENT_PROOF_LIFETIME + 3000);
    await editInput("#plan-title", "Our Local-only night");
    if (acceptance === "later") {
      expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
      expect(acceptanceRecords()).toEqual(heldRecords);
      fetchMock.mockClear();
      if (actionName === "generate") {
        await openTune();
        await sortAgainFromTune();
      } else {
        await act(async () => (actionName === "Lock" ? lockButton() : action("Release this pub")).click());
      }
      await settle();
      expect(acceptanceRecords()).toEqual(heldRecords);
      expectNoRouteSave();
      return;
    }
    expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
      title: "Our Local-only night",
      acceptedAnchor: {
        venueId: accepted.acceptedVenueId, source: accepted.source, cityId: accepted.cityId,
        acceptedArea: accepted.acceptedArea, startsAt: accepted.startsAt, expiresAt: accepted.expiresAt,
      },
      routeReference: { operationKey: generated.operationKey },
    });
    expect(document.body.textContent).not.toContain("Your plan details could not be saved");
    if (actionName === "Release") {
      await act(async () => action("Release this pub").click());
      await settle();
      expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
      expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
    } else if (actionName === "Lock") {
      fetchMock.mockImplementation(async () => Response.json(createdAcceptedPlan(generated)));
      expect(await saveRoute()).toMatchObject({ groundingProof: generated.groundingProof });
      expect(sessionStorage.getItem(PLANNING_INTENT_STORAGE_KEY)).toBeNull();
    } else {
      fetchMock.mockClear();
      await openTune();
      await sortAgainFromTune();
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/plans/generate"))).toBe(true);
      expect(readPlanRouteDraftEnvelope(localStorage)?.value.groundingProof).toBe(generated.groundingProof);
      expect(document.body.textContent).not.toContain("The saved planning request changed");
    }
  },
);
