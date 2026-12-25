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
import { settlePlanComposer as settle } from "./helpers/planComposerHarness";
import { PLAN_INTAKE_STORAGE_KEY, readPlanIntakeDraftWithMetadata, writePlanIntakeDraft } from "@/lib/planIntake";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope } from "@/lib/planDraft";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, readPlanRouteDraftEnvelope } from "@/lib/planRouteDraft";
import { acceptMapVenue } from "@/lib/mapAcceptance";
import { transferGeneratedRouteToDraft } from "@/lib/mapRouteTransfer";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { readPlanningIntent } from "@/lib/planningIntent";
import { registerPlanSaveSuite, T0, acceptanceRecords, action, attemptRouteSave, createdAcceptedPlan, editInput, expectExpiredCorrelatedPreview, expectNoRouteSave, expectOriginalExpiredRouteRecords, fetchMock, generateAcceptedRouteForLock, generatedProofFixture, lockButton, rejectSessionRecordWrites, remountComposer, saveCorrelatedRouteBeforeProofExpiry } from "./helpers/planRequestSaveHarness";

registerPlanSaveSuite(authSeedFixture);

it.each(
  (["route V1", "route V2", "Plan V1", "Plan V2", "intake", "intent"] as const).flatMap((record) =>
    (["before Lock", "during POST", "during PATCH"] as const).map((when) => ({ record, when }))),
)("preserves all records when another tab replaces $record $when", async ({ record, when }) => {
  const { advance, generated } = await generateAcceptedRouteForLock();
  let newerRecords: ReturnType<typeof acceptanceRecords> | null = null;
  function replaceRecord() {
    advance(2000);
    if (record === "intent") {
      const previous = readPlanningIntent()!;
      expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-new" }).accepted).toBe(true);
      expect(readPlanningIntent()?.acceptedAt).not.toBe(previous.acceptedAt);
      expect(readPlanningIntent()?.acceptedVenueId).toBe(previous.acceptedVenueId);
    } else {
      const storage = record.startsWith("Plan") ? sessionStorage : localStorage;
      const key = record === "Plan V1" ? PLAN_DRAFT_KEY : record === "Plan V2" ? PLAN_DRAFT_V2_KEY
        : record === "route V1" ? PLAN_ROUTE_DRAFT_KEY : record === "route V2" ? PLAN_ROUTE_DRAFT_V2_KEY
          : PLAN_INTAKE_STORAGE_KEY;
      const replacement = JSON.parse(storage.getItem(key)!);
      if (record === "Plan V1") replacement.title = "Newer night";
      if (record === "Plan V2") replacement.draft.title = "Newer night";
      if (record === "route V1") replacement.createOperationKey = "newer-route-operation";
      if (record === "route V2") replacement.operationKey = "newer-route-operation";
      if (record === "intake") replacement.draft.answers.groupSize = 7;
      storage.setItem(key, JSON.stringify(replacement));
    }
    newerRecords = acceptanceRecords();
  }
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input) === "/api/plans") {
      if (when === "during POST") replaceRecord();
      return Response.json(createdAcceptedPlan(generated));
    }
    if (String(input) === "/api/plans/accepted-lock-plan" && init?.method === "PATCH") {
      if (when === "during PATCH") replaceRecord();
      return Response.json({});
    }
    return Response.json([]);
  });
  if (when === "before Lock") replaceRecord();
  await act(async () => lockButton().click());
  await vi.waitFor(() => expect(document.querySelector("#plan-composer-error")?.textContent).toContain("The saved planning request changed"));
  expect(newerRecords).not.toBeNull();
  expect(acceptanceRecords()).toEqual(newerRecords);
  const posts = fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans");
  expect(posts).toHaveLength(when === "before Lock" ? 0 : 1);
  const patches = fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
  expect(patches).toHaveLength(when === "during PATCH" ? 1 : 0);
  await editInput("#plan-title", "Do not replace the newer night");
  await act(async () => action("Release this pub").click());
  await settle();
  expect(acceptanceRecords()).toEqual(newerRecords);
});

it("clears owned acceptance records only after Lock metadata succeeds", async () => {
  const { generated } = await generateAcceptedRouteForLock();
  const heldRecords = acceptanceRecords();
  let patched = false;
  fetchMock.mockImplementation(async (input, init) => {
    if (String(input) === "/api/plans") return Response.json(createdAcceptedPlan(generated));
    if (String(input) === "/api/plans/accepted-lock-plan" && init?.method === "PATCH") {
      expect(acceptanceRecords()).toEqual(heldRecords);
      patched = true;
      return Response.json({});
    }
    return Response.json([]);
  });
  await act(async () => lockButton().click());
  await vi.waitFor(() => expect(acceptanceRecords()).toEqual([null, null, null, null, null, null]));
  expect(patched).toBe(true);
  expect(document.querySelector("#plan-composer-error")).toBeNull();
});

it("restores ordered stops as a preview after proof expires with Session writes blocked", async () => {
  const fixture = await saveCorrelatedRouteBeforeProofExpiry();
  for (const afterExpiry of [1, 1000]) {
    fixture.advance(fixture.proofExpiresAt - T0 + afterExpiry);
    await remountComposer();
    await expectExpiredCorrelatedPreview();
    expect(document.body.textContent).toContain("Shown on the invite as @Captain");
    await attemptRouteSave();
    expect(document.body.textContent).toContain("Refresh the route before locking it in. Your previous preview is still safe.");
    expectOriginalExpiredRouteRecords(fixture);
    expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(fixture.sessionV1);
    expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(fixture.sessionV2);
  }
});

it.each([
  { selector: "#plan-title", key: "title", value: "Our later night", refused: "both" },
  { selector: "#plan-title", key: "title", value: "Our later night", refused: "none" },
  { selector: "#plan-title", key: "title", value: "Our later night", refused: "v1" },
  { selector: "#plan-title", key: "title", value: "Our later night", refused: "v2" },
] as const)("preserves an expired route on a $key edit when Session refuses $refused", async ({ selector, key, value, refused }) => {
  const fixture = await saveCorrelatedRouteBeforeProofExpiry();
  fixture.advance(fixture.proofExpiresAt - T0 + 1);
  await remountComposer();
  await expectExpiredCorrelatedPreview();
  const original = document.querySelector<HTMLInputElement>(selector)?.value;
  expect(original).toBeDefined();
  if (refused !== "both") vi.stubGlobal("sessionStorage", fixture.session);
  if (refused === "v1" || refused === "v2") {
    rejectSessionRecordWrites([refused === "v1" ? PLAN_DRAFT_KEY : PLAN_DRAFT_V2_KEY]);
  }
  const writable = refused === "none";
  const editedAt = fixture.proofExpiresAt + 2000;
  fixture.advance(editedAt - T0);
  await editInput(selector, value);

  expect(document.querySelector<HTMLInputElement>(selector)?.value).toBe(value);
  await expectExpiredCorrelatedPreview();
  expectOriginalExpiredRouteRecords(fixture);
  if (writable) {
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      savedAt: new Date(editedAt).toISOString(), draft: {
        [key]: value, routeReference: { savedAt: fixture.savedAt, operationKey: fixture.operationKey },
      },
    });
    expect(document.body.textContent).not.toContain("could not be saved on this device");
  } else {
    expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
    expect(document.body.textContent).not.toContain("Your route could not be saved");
    if (refused === "v2") {
      expect(JSON.parse(sessionStorage.getItem(PLAN_DRAFT_KEY)!)).toMatchObject({
        [key]: value, routeReference: { savedAt: fixture.savedAt, operationKey: fixture.operationKey },
        stops: [{ venueId: "venue-a" }, { venueId: "venue-b" }, { venueId: "venue-c" }],
      });
    } else expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(fixture.sessionV1);
    expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(fixture.sessionV2);
  }

  fixture.advance(fixture.proofExpiresAt - T0 + 3000);
  await remountComposer();
  await expectExpiredCorrelatedPreview();
  expectOriginalExpiredRouteRecords(fixture);
  expect(document.querySelector<HTMLInputElement>(selector)?.value).toBe(writable ? value : original);
  await attemptRouteSave();
});

it.each(["Map replacement", "missing intake reference"] as const)(
  "refuses to write old stops to writable Session after %s", async (change) => {
    const fixture = await saveCorrelatedRouteBeforeProofExpiry();
    fixture.advance(fixture.proofExpiresAt - T0 + 1);
    await remountComposer();
    await expectExpiredCorrelatedPreview();
    vi.stubGlobal("sessionStorage", fixture.session);
    const changedAt = fixture.proofExpiresAt + 2000;
    fixture.advance(changedAt - T0);
    const replacement = {
      ...generatedProofFixture(3), operationKey: "later-map-operation",
      groundingProof: `${btoa(JSON.stringify({ v: 1, expiresAt: changedAt + 2 * 60 * 60 * 1000 }))}.map-test-signature`,
      stops: [
        { venueId: "venue-d", venueName: "Pub D" },
        { venueId: "venue-e", venueName: "Pub E" },
        { venueId: "venue-f", venueName: "Pub F" },
      ],
    };
    if (change === "Map replacement") {
      expect(transferGeneratedRouteToDraft(replacement, localStorage, "map-generated", changedAt)).toBe(true);
    } else {
      const intake = readPlanIntakeDraftWithMetadata(localStorage)!;
      expect(writePlanIntakeDraft(intake.draft, localStorage, changedAt, undefined, intake.explicitNightContext)).toBe(true);
      expect(readPlanIntakeDraftWithMetadata(localStorage)?.routeReference).toBeUndefined();
    }
    const routeV1 = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
    const routeV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
    const intake = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);

    fixture.advance(fixture.proofExpiresAt - T0 + 3000);
    await editInput("#plan-title", "Our later night");
    expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Our later night");
    expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
    expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(fixture.sessionV1);
    expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(fixture.sessionV2);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);
    expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intake);

    fixture.advance(fixture.proofExpiresAt - T0 + 4000);
    await remountComposer();
    if (change === "Map replacement") {
      expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(["Pub D", "Pub E", "Pub F"]);
      expect([...document.querySelectorAll<HTMLAnchorElement>(".planStop__open")]
        .map((node) => new URL(node.href).searchParams.get("sel"))).toEqual(["venue-d", "venue-e", "venue-f"]);
      expect(readPlanRouteDraftEnvelope(localStorage)).toMatchObject({
        savedAt: new Date(changedAt).toISOString(), value: {
          operationKey: replacement.operationKey, groundingProof: replacement.groundingProof, routeStale: false,
        },
      });
      expect(document.querySelector("#plan-route-stale-title")).toBeNull();
    } else expect(document.querySelector(".planStop__name")).toBeNull();
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);
    expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intake);
    expectNoRouteSave();
  },
);

it("revokes the expired route reference after a genuinely new request", async () => {
  const fixture = await saveCorrelatedRouteBeforeProofExpiry();
  fixture.advance(fixture.proofExpiresAt - T0 + 1);
  await remountComposer();
  await editInput("#plan-title", "Our later night");
  expectOriginalExpiredRouteRecords(fixture);

  fixture.advance(fixture.proofExpiresAt - T0 + 2000);
  fixture.session.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({
    query: "Two pubs in Clapham tonight", stopIds: [], stopNames: [], createdAt: new Date().toISOString(),
  }));
  await remountComposer();
  expect(readPlanIntakeDraftWithMetadata(localStorage)).toMatchObject({
    routeReference: null, draft: { answers: { stopCount: 2 } },
  });
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(fixture.sessionV1);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(fixture.sessionV2);
  expectNoRouteSave();

  fixture.advance(fixture.proofExpiresAt - T0 + 3000);
  await remountComposer();
  expect(document.querySelector("[data-result='true']")).toBeNull();
  expect(document.querySelector(".planStop__name")).toBeNull();
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.routeReference).toBeNull();
  expectNoRouteSave();
});
