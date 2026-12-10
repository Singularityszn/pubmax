// @vitest-environment jsdom

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/components/plan/planCoverPreset", async (importOriginal) => (await import("./helpers/planCoverTestMock")).planCoverPresetWithoutUpload(await importOriginal()));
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
import PlanComposer from "@/components/plan/PlanComposer";
import { openPlanSuggestions, settlePlanComposer as settle } from "./helpers/planComposerHarness";
import { createPlanIntakeDraft, PLAN_INTAKE_STORAGE_KEY, readPlanIntakeDraftWithMetadata, skipRemainingPlanIntake, writePlanIntakeDraft } from "@/lib/planIntake";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, readPlanRouteDraftEnvelope } from "@/lib/planRouteDraft";
import { acceptMapVenue } from "@/lib/mapAcceptance";
import { transferGeneratedRouteToDraft } from "@/lib/mapRouteTransfer";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { PLANNING_INTENT_STORAGE_KEY, readPlanningIntent } from "@/lib/planningIntent";
import { registerPlanSaveSuite, CLEAR_REQUEST, CLIENT_PROOF_LIFETIME, T0, acceptanceRecords, action, attemptRouteSave, clientProof, createdAcceptedPlan, editInput, expectExpiredCorrelatedPreview, expectNoRouteSave, expectRequestField, fetchMock, generateAcceptedRouteForLock, generatedProofFixture, lockButton, mountComposer, openTune, pinClock, reconciledGenerationContext, rejectSessionRecordWrites, remountComposer, root, seedLaterMapAcceptance, sortAgainFromTune } from "./helpers/planRequestSaveHarness";

registerPlanSaveSuite(authSeedFixture);

it.each([
  "release", "anchor expiry", "proof expiry", "foreign replacement",
  "Local replacement during Release", "Local replacement during intake read",
  "live acceptance Release", "live acceptance Lock",
] as const)(
  "recovers generated Local stops after %s with a prior provisional V1 and both Session writes refused",
  async (transition) => {
    const { advance } = await seedLaterMapAcceptance("v2");
    await remountComposer();
    const accepted = readPlanningIntent({ storage: sessionStorage })!;
    const expiresAt = Date.parse(accepted.expiresAt);
    const writableSession = sessionStorage;
    rejectSessionRecordWrites([PLAN_DRAFT_V2_KEY]);
    advance(CLIENT_PROOF_LIFETIME + 2000);
    await editInput("#plan-title", "Our provisional request");
    const released = transition === "release";
    if (released) {
      await act(async () => action("Release this pub").click());
      await settle();
      expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
      expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
    }
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      legacy: true, savedAt: null, draft: {
        provisionalStop: true, provisionalSavedAt: new Date(Date.now()).toISOString(),
        stops: [{ venueId: "venue-new" }],
      },
    });
    const oldPlan = sessionStorage.getItem(PLAN_DRAFT_KEY);
    expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBeNull();

    rejectSessionRecordWrites([PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY]);
    advance(expiresAt - T0 - 1000);
    const generatedAt = new Date(Date.now()).toISOString();
    const proofExpiresAt = Date.now() + CLIENT_PROOF_LIFETIME;
    const fixture = generatedProofFixture(3);
    const generated = {
      ...fixture, operationKey: "generation-after-v1-provisional",
      groundingProof: `${btoa(JSON.stringify({ v: 1, expiresAt: proofExpiresAt }))}.client-fixture`,
      ...(released ? {} : {
        anchored: true, grounded: true, outcome: "route",
        anchorVenueId: "venue-new", anchorSource: "map-search",
        stops: [{ venueId: "venue-new", venueName: "New Pub" }, ...fixture.stops.slice(1)],
      }),
    };
    fetchMock.mockImplementation(async (input) => Response.json(
      String(input).includes("/api/plans/generate") ? generated : [{ id: "venue-new", name: "New Pub" }],
    ));
    await editInput("#plan-concierge-query", "Three pubs in Clapham tonight");
    await act(async () => action("Make a plan").click());
    await settle();
    const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
    const request = JSON.parse(String(post[1]?.body));
    expect(request).toMatchObject({ query: "Three pubs in Clapham tonight" });
    if (released) expect(request).not.toHaveProperty("anchor");
    else expect(request).toMatchObject({ anchor: { venueId: "venue-new", source: "map-search" } });
    expect(reconciledGenerationContext()).toMatchObject({ stopCount: 3, nightArea: "clapham" });
    expect(document.querySelector('[data-result="true"]')).not.toBeNull();
    const routeReference = { savedAt: generatedAt, operationKey: generated.operationKey };
    expect(readPlanRouteDraftEnvelope(localStorage)).toMatchObject({
      savedAt: generatedAt, value: {
        operationKey: generated.operationKey, groundingProof: generated.groundingProof, routeStale: false,
        stops: generated.stops.map(({ venueId }) => expect.objectContaining({ venueId })),
      },
    });
    expect(readPlanIntakeDraftWithMetadata(localStorage)).toMatchObject({ routeReference });
    const routeV1 = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
    const routeV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
    const intake = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);

    if (transition === "live acceptance Release" || transition === "live acceptance Lock") {
      await remountComposer();
      expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("New Pub");
      expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent))
        .toEqual(generated.stops.map(({ venueName }) => venueName));
      vi.stubGlobal("sessionStorage", writableSession);
      await editInput("#plan-title", "Our recovered accepted night");
        expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
        title: "Our recovered accepted night",
        acceptedAnchor: {
          venueId: accepted.acceptedVenueId, source: accepted.source, cityId: accepted.cityId,
          acceptedArea: accepted.acceptedArea, startsAt: accepted.startsAt, expiresAt: accepted.expiresAt,
        },
        routeReference,
      });
      expect(document.body.textContent).not.toContain("Your plan details could not be saved on this device");
      if (transition === "live acceptance Release") {
        await act(async () => action("Release this pub").click());
        await settle();
        expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
        expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
        expect(readPlanRouteDraftEnvelope(localStorage)?.value.stops.map(({ venueId }) => venueId))
          .toEqual(generated.stops.map(({ venueId }) => venueId));
      } else {
        fetchMock.mockImplementation(async (input) => Response.json(
          String(input) === "/api/plans" ? createdAcceptedPlan(generated) : {},
        ));
        await act(async () => lockButton().click());
        await vi.waitFor(() => expect(acceptanceRecords()).toEqual([null, null, null, null, null, null]));
        expect(fetchMock.mock.calls.some(([input, init]) =>
          String(input) === "/api/plans/accepted-lock-plan" && init?.method === "PATCH")).toBe(true);
        expect(document.querySelector("#plan-composer-error")).toBeNull();
      }
      return;
    }

    advance(expiresAt - T0);
    expect(readPlanningIntent({ storage: sessionStorage, cleanupInvalid: false })).toBeNull();
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.acceptedAnchor).toBeUndefined();
    await remountComposer();
    expect(document.querySelector('[data-result="true"]')).not.toBeNull();
    expect(document.querySelector("#plan-route-stale-title")).toBeNull();
    expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent))
      .toEqual(generated.stops.map(({ venueName }) => venueName));
    expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(oldPlan);
    expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBeNull();
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);
    expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intake);
    expectNoRouteSave();

    if (released) return;
    if (transition === "foreign replacement") {
      vi.stubGlobal("sessionStorage", writableSession);
      advance(expiresAt - T0 + 1000);
      expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-foreign" }).accepted).toBe(true);
      const foreignIntent = readPlanningIntent({ storage: sessionStorage });
      expect(writePlanDraftEnvelope({
        ...CLEAR_REQUEST, title: "Other request",
        stops: [{ key: 1, venueId: "venue-foreign", venueName: "Foreign Pub" }],
      }, "manual", sessionStorage).v2).toBe(true);
      const foreignV1 = sessionStorage.getItem(PLAN_DRAFT_KEY);
      const foreignV2 = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
      await act(async () => action("Release this pub").click());
      await settle();
      await editInput("#plan-title", "Do not replace the other request");
      expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
      expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(foreignV1);
      expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(foreignV2);
      expect(readPlanningIntent({ storage: sessionStorage })).toEqual(foreignIntent);
      expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
      expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);
      expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intake);
      expectNoRouteSave();
      return;
    }
    let retainedReference = routeReference;
    const interposeBeforeEffect = transition === "Local replacement during Release";
    const interposeAtIntake = transition === "Local replacement during intake read";
    if (transition === "anchor expiry" || interposeBeforeEffect || interposeAtIntake) {
      expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("New Pub");
      const releaseOffset = expiresAt - T0 + 1000;
      const effectOffset = releaseOffset + 1000;
      const foreignOffset = interposeAtIntake ? effectOffset : releaseOffset + 500;
      const intentBytes = sessionStorage.getItem(PLANNING_INTENT_STORAGE_KEY);
      let releaseWritten = false;
      let intakeReadAt = 0;
      let foreignRoutePair: { v1: string | null; v2: string | null } | null = null;
      advance(releaseOffset);
      const write = Storage.prototype.setItem;
      const clockTick = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
        write.call(this, key, value);
        if (this === localStorage && key === PLAN_ROUTE_DRAFT_V2_KEY && !releaseWritten) {
          releaseWritten = true;
          if (!interposeBeforeEffect) advance(effectOffset);
        }
      });
      function writeForeignRoute() {
        advance(foreignOffset);
        const now = Date.now();
        expect(transferGeneratedRouteToDraft({
          ...generatedProofFixture(3), operationKey: "foreign-release-window-route",
          groundingProof: `${btoa(JSON.stringify({ v: 1, expiresAt: now + CLIENT_PROOF_LIFETIME }))}.client-fixture`,
        }, localStorage, "map-generated", now)).toBe(true);
        foreignRoutePair = {
          v1: localStorage.getItem(PLAN_ROUTE_DRAFT_KEY),
          v2: localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY),
        };
        advance(effectOffset);
      }
      const readSession = sessionStorage.getItem.bind(sessionStorage);
      const interposeSession = vi.spyOn(sessionStorage, "getItem").mockImplementation((key) => {
        const value = readSession(key);
        if (interposeBeforeEffect && releaseWritten && !foreignRoutePair && key === PLAN_DRAFT_KEY) writeForeignRoute();
        return value;
      });
      const readStorage = Storage.prototype.getItem;
      const interposeIntake = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
        const value = readStorage.call(this, key);
        if (!interposeAtIntake || !releaseWritten || foreignRoutePair || this !== localStorage) return value;
        if (key === PLAN_INTAKE_STORAGE_KEY) {
          intakeReadAt = Date.now();
          writeForeignRoute();
        }
        return value;
      });
      try {
        await act(async () => action("Release this pub").click());
        await settle();
      } finally {
        interposeIntake.mockRestore();
        interposeSession.mockRestore();
        clockTick.mockRestore();
      }
      if (interposeBeforeEffect || interposeAtIntake) {
        if (interposeAtIntake) {
          expect(intakeReadAt).toBe(T0 + effectOffset);
        }
        expect(foreignRoutePair).not.toBeNull();
        const expectForeignRoute = () => {
          expect(readPlanRouteDraftEnvelope(localStorage)).toMatchObject({
            savedAt: new Date(T0 + foreignOffset).toISOString(),
            value: { operationKey: "foreign-release-window-route" },
          });
          expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(foreignRoutePair?.v1);
          expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(foreignRoutePair?.v2);
          expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intake);
          expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(oldPlan);
          expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBeNull();
          expect(sessionStorage.getItem(PLANNING_INTENT_STORAGE_KEY)).toBe(intentBytes);
        };
        expectForeignRoute();
        expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
        vi.stubGlobal("sessionStorage", writableSession);
        await editInput("#plan-title", "Do not overwrite the intervening route");
        expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
        expectForeignRoute();
        expectNoRouteSave();
        return;
      }
      retainedReference = { savedAt: new Date(T0 + effectOffset).toISOString(), operationKey: generated.operationKey };
      expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)!)).toMatchObject({
        savedAt: new Date(T0 + releaseOffset).toISOString(), groundingProof: null, anchorVenueId: null,
      });
      expect(readPlanRouteDraftEnvelope(localStorage)).toMatchObject({
        savedAt: retainedReference.savedAt,
        value: { operationKey: generated.operationKey, groundingProof: null, anchorVenueId: null },
      });
      expect(readPlanIntakeDraftWithMetadata(localStorage)).toMatchObject({
        savedAt: retainedReference.savedAt, routeReference: retainedReference,
      });
      expect(document.body.textContent).toContain("Your stops were saved, but your route details");
    } else {
      advance(proofExpiresAt - T0 + 1);
      expect(readPlanRouteDraftEnvelope(localStorage)?.value).toMatchObject({
        groundingProof: null, routeStale: true, operationKey: generated.operationKey,
      });
    }

    const previewV1 = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
    const previewV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
    const previewIntake = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
    const expectStoredPreview = () => {
      expect(readPlanRouteDraftEnvelope(localStorage)?.savedAt).toBe(retainedReference.savedAt);
      expect(readPlanIntakeDraftWithMetadata(localStorage)?.routeReference).toEqual(retainedReference);
      expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(previewV1);
      expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(previewV2);
      expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(previewIntake);
    };
    const expectUnverifiedRoute = async () => {
      expect([...document.querySelectorAll<HTMLAnchorElement>(".planStop__open")]
        .map((node) => new URL(node.href).searchParams.get("sel"))).toEqual(generated.stops.map(({ venueId }) => venueId));
      await vi.waitFor(() => expect(document.querySelector("#plan-route-stale-title")?.textContent).toBe("This route needs a refresh"));
      expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
      expect(document.body.textContent).toContain("Opening and travel checks are unavailable");
      expect(lockButton().getAttribute("aria-disabled")).toBe("true");
      expect(action("Regenerate route").disabled).toBe(false);
      expectStoredPreview();
    };
    await remountComposer();
    await expectUnverifiedRoute();
    await attemptRouteSave();
    advance(Date.now() - T0 + 1000);
    await editInput("#plan-title", "Unsaved preview title");
    expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
    expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(oldPlan);
    expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBeNull();
    expectStoredPreview();

    vi.stubGlobal("sessionStorage", writableSession);
    advance(Date.now() - T0 + 1000);
    await editInput("#plan-title", "Saved preview title");
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      savedAt: new Date(Date.now()).toISOString(),
      draft: { title: "Saved preview title", routeReference: retainedReference },
    });
    expect(document.body.textContent).not.toContain("Your plan details could not be saved on this device");
    await remountComposer();
    await expectUnverifiedRoute();
    expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Saved preview title");
    expectNoRouteSave();
  },
);

it("still revokes and then generates from a genuine new request with a later accepted pub", async () => {
  const { advance, routeV1, routeV2 } = await seedLaterMapAcceptance("v2");
  await remountComposer();
  advance(CLIENT_PROOF_LIFETIME + 2000);
  sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query: "Three pubs in Clapham tonight" }));
  await remountComposer();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
    conciergeQuery: "Three pubs in Clapham tonight", routeReference: null,
  });
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.routeReference).toBeNull();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);
  await remountComposer();
  expectRequestField("#plan-concierge-query", "Three pubs in Clapham tonight", "Make a plan");
  expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("New Pub");
  expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(["New Pub"]);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);
  await attemptRouteSave();
  expect(document.body.textContent).toContain("Refresh the route before locking it in.");
  const now = Date.now();
  const generated = {
    ...generatedProofFixture(3), operationKey: "genuine-new-route",
    groundingProof: `${btoa(JSON.stringify({ v: 1, expiresAt: now + CLIENT_PROOF_LIFETIME }))}.new-client-fixture`,
    anchored: true, grounded: true, outcome: "route", anchorVenueId: "venue-new", anchorSource: "map-search",
    stops: [{ venueId: "venue-new", venueName: "New Pub" }, ...generatedProofFixture(3).stops.slice(1)],
  };
  fetchMock.mockImplementation(async (input) => Response.json(
    String(input).includes("/api/plans/generate") ? generated : [{ id: "venue-new", name: "New Pub" }],
  ));
  await act(async () => action("Make a plan").click());
  await settle();
  const generation = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1);
  expect(JSON.parse(String(generation?.[1]?.body))).toMatchObject({ anchor: { venueId: "venue-new", source: "map-search" } });
  expect(readPlanRouteDraftEnvelope(localStorage)?.value).toMatchObject({
    operationKey: generated.operationKey, routeStale: false, anchorVenueId: "venue-new",
  });
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    legacy: false,
    draft: { routeReference: { savedAt: new Date(now).toISOString(), operationKey: generated.operationKey } },
  });
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.provisionalStop).toBeUndefined();
  expect(document.querySelector('[data-result="true"]')).not.toBeNull();
  advance(CLIENT_PROOF_LIFETIME + 3000);
  await act(async () => action("Release this pub").click());
  await settle();
  expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
  expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)!)).toMatchObject({
    anchorVenueId: null, groundingProof: null,
    stops: [{ venueId: "venue-new" }, { venueId: "venue-b" }, { venueId: "venue-c" }],
  });
  expect(document.querySelector('[data-result="true"]')).not.toBeNull();
  expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.acceptedAnchor).toBeUndefined();

  advance(CLIENT_PROOF_LIFETIME + 4000);
  await editInput("#plan-title", "Our released route night");
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: new Date(Date.now()).toISOString(), draft: { title: "Our released route night" },
  });
  expect(document.body.textContent).not.toContain("Your plan details could not be saved on this device");
  advance(CLIENT_PROOF_LIFETIME + 5000);
  await editInput("#plan-title", "Our released route host");
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: new Date(Date.now()).toISOString(),
    draft: { title: "Our released route host" },
  });
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.provisionalStop).toBeUndefined();
  expect(document.body.textContent).not.toContain("Your plan details could not be saved on this device");
  await remountComposer();
  expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
  expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Our released route host");
  expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent))
    .toEqual(["New Pub", "Pub B", "Pub C"]);
  expectNoRouteSave();
});

it.each(
  (["mounted", "recovered", "recovered without intent"] as const).flatMap((composer) =>
    (["intent", "Plan", "route", "all"] as const).map((replacement) => ({ composer, replacement }))),
)("protects newer $replacement records after generation with the $composer acceptance", async ({ composer, replacement }) => {
  const { advance } = await seedLaterMapAcceptance("v2");
  sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query: "Three pubs in Clapham tonight" }));
  await remountComposer();
  advance(CLIENT_PROOF_LIFETIME + 2000);
  const generated = {
    ...generatedProofFixture(3), operationKey: "owned-generated-route",
    groundingProof: clientProof("owned-generated-route"),
    anchored: true, grounded: true, outcome: "route", anchorVenueId: "venue-new", anchorSource: "map-search",
    stops: [{ venueId: "venue-new", venueName: "New Pub" }, ...generatedProofFixture(3).stops.slice(1)],
  };
  fetchMock.mockImplementation(async (input) => Response.json(
    String(input).includes("/api/plans/generate") ? generated : [{ id: "venue-new", name: "New Pub" }],
  ));
  await act(async () => action("Make a plan").click());
  await settle();
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    legacy: false, draft: { routeReference: { operationKey: generated.operationKey } },
  });
  expect(JSON.parse(sessionStorage.getItem(PLAN_DRAFT_KEY)!)).toMatchObject({
    routeReference: { operationKey: generated.operationKey },
  });
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.provisionalStop).toBeUndefined();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).not.toBeNull();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).not.toBeNull();
  if (composer === "recovered without intent") sessionStorage.removeItem(PLANNING_INTENT_STORAGE_KEY);
  if (composer !== "mounted") await remountComposer();
  expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("New Pub");
  advance(CLIENT_PROOF_LIFETIME + 3000);
  await editInput("#plan-title", "Our generated night");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.title).toBe("Our generated night");
  expect(document.body.textContent).not.toContain("could not be saved");

  advance(CLIENT_PROOF_LIFETIME + 4000);
  if (replacement === "intent" || replacement === "all") {
    expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-foreign" }).accepted).toBe(true);
  }
  if (replacement === "Plan" || replacement === "all") {
    expect(writePlanDraftEnvelope({
      ...CLEAR_REQUEST, title: "Newer saved night",
      stops: [{ key: 1, venueId: "venue-foreign", venueName: "Foreign Pub" }],
    }, "manual", sessionStorage).v2).toBe(true);
  }
  if (replacement === "route" || replacement === "all") {
    expect(transferGeneratedRouteToDraft({
      ...generatedProofFixture(3), operationKey: "newer-foreign-route", groundingProof: clientProof("foreign-route"),
      outcome: "route", anchorVenueId: "venue-a", anchorSource: "near",
    }, localStorage, "map-generated")).toBe(true);
  }
  const records = () => [
    sessionStorage.getItem(PLANNING_INTENT_STORAGE_KEY),
    sessionStorage.getItem(PLAN_DRAFT_KEY), sessionStorage.getItem(PLAN_DRAFT_V2_KEY),
    localStorage.getItem(PLAN_ROUTE_DRAFT_KEY), localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY),
    localStorage.getItem(PLAN_INTAKE_STORAGE_KEY),
  ];
  const newerRecords = records();
  advance(CLIENT_PROOF_LIFETIME + 5000);
  await editInput("#plan-title", "Do not replace newer records");
  expect(records()).toEqual(newerRecords);
  expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
  await act(async () => action("Release this pub").click());
  await settle();
  expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
  expect(records()).toEqual(newerRecords);
  advance(CLIENT_PROOF_LIFETIME + 6000);
  await editInput("#plan-title", "Do not replace newer records after Release");
  expect(records()).toEqual(newerRecords);
});

it.each(
  (["v1", "v2"] as const).flatMap((format) =>
    (["Plan", "route", "intake", "intent"] as const).flatMap((record) =>
      (["response", "body"] as const).map((when) => ({ format, record, when })))),
)("protects $record during generation $when from an ownerless expired $format preview", async ({ format, record, when }) => {
  const { advance } = await seedLaterMapAcceptance(format);
  sessionStorage.clear();
  await remountComposer();
  await expectExpiredCorrelatedPreview();
  expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
  let newerRecords: ReturnType<typeof acceptanceRecords> | null = null;
  function replaceRecord() {
    advance(CLIENT_PROOF_LIFETIME + 2000);
    if (record === "Plan") {
      expect(writePlanDraftEnvelope({ ...CLEAR_REQUEST, title: "A newer night" }, "manual", sessionStorage).v2).toBe(true);
    } else if (record === "route") {
      const route = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
      localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify({
        ...route, savedAt: new Date(Date.now()).toISOString(), createOperationKey: "newer-route",
        groundingProof: clientProof("newer-route"),
      }));
    } else if (record === "intake") {
      const intake = readPlanIntakeDraftWithMetadata(localStorage)!.draft;
      expect(writePlanIntakeDraft({ ...intake, answers: { ...intake.answers, groupSize: 7 } }, localStorage)).toBe(true);
    } else {
      expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-foreign" }).accepted).toBe(true);
    }
    newerRecords = acceptanceRecords();
  }
  const refreshed = {
    ...generatedProofFixture(3), operationKey: "obsolete-preview-refresh", groundingProof: clientProof("refresh"),
  };
  fetchMock.mockImplementation(async (input) => {
    if (!String(input).includes("/api/plans/generate")) return Response.json([]);
    if (when === "response") replaceRecord();
    const response = Response.json(refreshed);
    if (when === "body") {
      response.json = async () => {
        replaceRecord();
        return refreshed;
      };
    }
    return response;
  });
  await act(async () => action("Regenerate route").click());
  await settle();
  expect(newerRecords).not.toBeNull();
  expect(acceptanceRecords()).toEqual(newerRecords);
  expect(document.querySelector("#plan-composer-error")?.textContent).toContain("The saved planning request changed");
  expect(lockButton().getAttribute("aria-disabled")).toBe("true");
  await editInput("#plan-title", "Do not overwrite the newer night");
  expect(acceptanceRecords()).toEqual(newerRecords);
});

it("preserves replacement intake when a provisional request changes", async () => {
  const advance = pinClock();
  expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-new" }).accepted).toBe(true);
  fetchMock.mockImplementation(async () => Response.json([{ id: "venue-new", name: "New Pub" }]));
  await mountComposer();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();
  advance(1000);
  const intake = skipRemainingPlanIntake(createPlanIntakeDraft());
  expect(writePlanIntakeDraft({ ...intake, answers: { ...intake.answers, groupSize: 7 } }, localStorage)).toBe(true);
  const newerRecords = acceptanceRecords();
  await editInput("#plan-concierge-query", "Three pubs in Clapham tonight");
  expect(acceptanceRecords()).toEqual(newerRecords);
  expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
  await act(async () => action("Release this pub").click());
  await settle();
  expect(acceptanceRecords()).toEqual(newerRecords);
});

it.each((["sign-out", "account switch"] as const).flatMap((departure) =>
  (["save", "generation response", "generation body", "Lock response", "Lock body", "Lock PATCH", "owned Lock"] as const)
    .map((step) => ({ departure, step }))))(
  "protects planning records at $step after $departure without restoring private inputs",
  async ({ departure, step }) => {
    const advance = pinClock();
    authSeedFixture.user = { id: "departing-account" };
    await mountComposer();
    await editInput("#plan-describe-first-query", "Private Soho night");
    advance(1000);
    authSeedFixture.user = departure === "sign-out" ? null : { id: "arriving-account" };
    await act(async () => { root!.render(createElement(PlanComposer)); });
    await settle();
    await openPlanSuggestions();
    expectRequestField("#plan-describe-first-query", "", "Plan it");
    expect(document.body.textContent).not.toContain("Private Soho night");
    expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
    if (departure === "sign-out") {
      authSeedFixture.user = { id: "arriving-account" };
      await act(async () => { root!.render(createElement(PlanComposer)); });
      await settle();
    }

    const generated = generatedProofFixture(3);
    let newerRecords: ReturnType<typeof acceptanceRecords> | null = null;
    function replaceRecords() {
      advance(3000);
      expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-new" }).accepted).toBe(true);
      expect(writePlanDraftEnvelope({ ...CLEAR_REQUEST, title: "Newer saved night" }, "manual", sessionStorage).v2).toBe(true);
      expect(transferGeneratedRouteToDraft({ ...generated, operationKey: "newer-route" }, localStorage, "map-generated")).toBe(true);
      expect(writePlanIntakeDraft(skipRemainingPlanIntake(createPlanIntakeDraft()), localStorage)).toBe(true);
      newerRecords = acceptanceRecords();
    }
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const generating = url.includes("/api/plans/generate");
      const creating = url === "/api/plans";
      const patching = init?.method === "PATCH";
      if ((generating && step === "generation response") || (creating && step === "Lock response")
        || (patching && step === "Lock PATCH")) replaceRecords();
      const body = generating ? generated : creating ? createdAcceptedPlan(generated) : {};
      const response = Response.json(body);
      if ((generating && step === "generation body") || (creating && step === "Lock body")) {
        response.json = async () => {
          replaceRecords();
          return body;
        };
      }
      return response;
    });
    advance(2000);
    await editInput("#plan-describe-first-query", "Three pubs in Clapham tonight");
    await act(async () => action("Plan it").click());
    await settle();
    if (!step.startsWith("generation")) {
      expect(readPlanRouteDraftEnvelope(localStorage)?.value.operationKey).toBe(generated.operationKey);
      expect(readPlanDraftEnvelope(sessionStorage)?.draft.stops).toHaveLength(3);
      expect(readPlanIntakeDraftWithMetadata(localStorage)?.routeReference?.operationKey).toBe(generated.operationKey);
      expect(lockButton().getAttribute("aria-disabled")).toBeNull();
      if (step === "save") {
        replaceRecords();
        await editInput("#plan-title", "Do not replace the newer night");
      } else {
        await act(async () => lockButton().click());
        await vi.waitFor(() => {
          if (step === "owned Lock") expect(acceptanceRecords()).toEqual([null, null, null, null, null, null]);
          else expect(document.querySelector("#plan-composer-error")?.textContent).toContain("The saved planning request changed");
        });
      }
    }
    if (step === "owned Lock") {
      expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans")).toHaveLength(1);
      expect(acceptanceRecords()).toEqual([null, null, null, null, null, null]);
      expect(document.querySelector("#plan-composer-error")).toBeNull();
    } else {
      expect(newerRecords).not.toBeNull();
      expect(acceptanceRecords()).toEqual(newerRecords);
      if (step === "save") {
        expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
      } else {
        expect(document.querySelector("#plan-composer-error")?.textContent).toContain("The saved planning request changed");
      }
      await editInput(step.startsWith("generation") ? "#plan-concierge-query" : "#plan-title", "Keep the newer request");
      expect(acceptanceRecords()).toEqual(newerRecords);
    }
  },
);

it.each(["save", "Release", "generate", "Lock"] as const)(
  "protects replacement intake on %s from a V2-only route without a live intent",
  async (actionName) => {
    const { advance, generated } = await generateAcceptedRouteForLock();
    const route = readPlanRouteDraftEnvelope(localStorage)!;
    expect(transferGeneratedRouteToDraft(generated, localStorage, "plan-generated", Date.parse(route.savedAt!))).toBe(true);
    sessionStorage.removeItem(PLANNING_INTENT_STORAGE_KEY);
    localStorage.removeItem(PLAN_ROUTE_DRAFT_KEY);
    await remountComposer();
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();
    expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("New Pub");
    if (actionName === "generate") await openTune();
    advance(2000);
    const intake = readPlanIntakeDraftWithMetadata(localStorage)!.draft;
    expect(writePlanIntakeDraft({ ...intake, answers: { ...intake.answers, groupSize: 7 } }, localStorage)).toBe(true);
    const newerRecords = acceptanceRecords();
    fetchMock.mockImplementation(async (input) => Response.json(
      String(input).includes("/api/plans/generate") ? generated : createdAcceptedPlan(generated),
    ));
    if (actionName === "save") await editInput("#plan-title", "Do not overwrite the newer intake");
    else if (actionName === "generate") await sortAgainFromTune();
    else await act(async () => (actionName === "Lock" ? lockButton() : action("Release this pub")).click());
    await settle();
    expect(acceptanceRecords()).toEqual(newerRecords);
    if (actionName === "Lock") expect(fetchMock.mock.calls.some(([input]) => String(input) === "/api/plans")).toBe(false);
  },
);

it("preserves intake replaced after Lock removes the legacy route", async () => {
  const { generated } = await generateAcceptedRouteForLock();
  const intake = readPlanIntakeDraftWithMetadata(localStorage)!.draft;
  let newerIntake: string | null = null;
  const remove = Storage.prototype.removeItem;
  const interpose = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(function (this: Storage, key) {
    remove.call(this, key);
    if (this === localStorage && key === PLAN_ROUTE_DRAFT_KEY && !newerIntake) {
      expect(writePlanIntakeDraft({ ...intake, answers: { ...intake.answers, groupSize: 7 } }, localStorage)).toBe(true);
      newerIntake = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
    }
  });
  fetchMock.mockImplementation(async (input) => Response.json(
    String(input) === "/api/plans" ? createdAcceptedPlan(generated) : {},
  ));
  try {
    await act(async () => lockButton().click());
    await vi.waitFor(() => expect(newerIntake).not.toBeNull());
    await settle();
  } finally {
    interpose.mockRestore();
  }
  expect(newerIntake).not.toBeNull();
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(newerIntake);
});

it.each(["venue", "source", "city", "area", "start", "expiry"] as const)(
  "does not adopt a different %s identity merely by reopening the older accepted route",
  async (field) => {
    await generateAcceptedRouteForLock();
    const intent = JSON.parse(sessionStorage.getItem(PLANNING_INTENT_STORAGE_KEY)!);
    if (field === "venue") intent.acceptedVenueId = "venue-foreign";
    if (field === "source") intent.source = "near";
    if (field === "city") intent.cityId = "manchester";
    if (field === "area") intent.acceptedArea = { kind: "night-patch", id: "clapham" };
    if (field === "start") intent.startsAt = "2026-11-03T21:00:00.000Z";
    if (field === "expiry") {
      intent.acceptedAt = new Date(Date.parse(intent.acceptedAt) + 1000).toISOString();
      intent.expiresAt = new Date(Date.parse(intent.expiresAt) + 1000).toISOString();
    }
    sessionStorage.setItem(PLANNING_INTENT_STORAGE_KEY, JSON.stringify(intent));
    expect(readPlanningIntent()).not.toBeNull();
    const newerRecords = acceptanceRecords();
    await remountComposer();
    expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("New Pub");
    await editInput("#plan-title", "Do not overwrite the newer acceptance");
    await act(async () => action("Release this pub").click());
    await settle();
    expect(acceptanceRecords()).toEqual(newerRecords);
  },
);
