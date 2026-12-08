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
import { rememberPlanHostName } from "@/lib/planHostName";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, readPlanRouteDraftEnvelope } from "@/lib/planRouteDraft";
import { acceptMapVenue } from "@/lib/mapAcceptance";
import { transferGeneratedRouteToDraft } from "@/lib/mapRouteTransfer";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { readPlanningIntent } from "@/lib/planningIntent";
import { registerPlanSaveSuite, CLIENT_PROOF_LIFETIME, T0, acceptanceRecords, action, attemptRouteSave, blockStorageWrites, createdAcceptedPlan, editInput, expectExpiredCorrelatedPreview, expectNoRouteSave, expectOriginalExpiredRouteRecords, fetchMock, generateAcceptedRouteForLock, generateFromDescription, generatedProofFixture, lockButton, mountComposer, pinClock, rejectRouteWrites, rejectSessionRecordWrites, remountComposer, saveCorrelatedRouteBeforeProofExpiry, seedLaterMapAcceptance } from "./helpers/planRequestSaveHarness";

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

it.each(["both", "v1-only", "v2-only"] as const)(
  "marks a clean-device Map acceptance as provisional through %s saves and Release",
  async (lane) => {
    const advance = pinClock();
    expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
    expect(readPlanRouteDraftEnvelope(localStorage)).toBeNull();
    const accepted = acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-new" }, { storage: sessionStorage });
    expect(accepted.accepted).toBe(true);
    if (lane !== "both") rejectSessionRecordWrites([lane === "v1-only" ? PLAN_DRAFT_V2_KEY : PLAN_DRAFT_KEY]);
    fetchMock.mockImplementation(async () => Response.json([{ id: "venue-new", name: "New Pub" }]));
    await mountComposer();
    advance(1000);
    await editInput("#plan-title", "Our first Map night");
    const expectProvisional = (held: boolean) => {
      const draft = readPlanDraftEnvelope(sessionStorage)?.draft;
      expect(draft).toMatchObject({
        title: "Our first Map night", provisionalStop: true,
        stops: [{ venueId: "venue-new", venueName: "New Pub" }],
      });
      if (held) expect(draft?.acceptedAnchor?.venueId).toBe("venue-new");
      else expect(draft?.acceptedAnchor).toBeUndefined();
      expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();
      expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBeNull();
      expect(document.querySelector('[data-result="true"]')).toBeNull();
    };
    expectProvisional(true);
    await remountComposer();
    expectProvisional(true);
    advance(2000);
    await act(async () => action("Release this pub").click());
    await settle();
    expectProvisional(false);
    expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
    await remountComposer();
    expectProvisional(false);
    expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
  },
);

it("leaves a genuine one-stop edit unmarked when only the legacy Session write succeeds", async () => {
  const advance = pinClock();
  const session = blockStorageWrites("sessionStorage");
  rememberPlanHostName(localStorage, "Captain");
  fetchMock.mockImplementation(async (input) => Response.json(
    String(input).includes("/api/plans/generate") ? generatedProofFixture(3) : [],
  ));
  await generateFromDescription("Three pubs in Clapham tonight");
  const route = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
  advance(CLIENT_PROOF_LIFETIME + 1);
  await remountComposer();
  await expectExpiredCorrelatedPreview();
  vi.stubGlobal("sessionStorage", session);
  rejectSessionRecordWrites([PLAN_DRAFT_V2_KEY]);
  rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]);

  for (const position of [3, 2]) {
    advance(CLIENT_PROOF_LIFETIME + (4 - position) * 1000);
    const remove = document.querySelector<HTMLButtonElement>(`button[aria-label="Remove stop ${position}"]`);
    expect(remove).not.toBeNull();
    await act(async () => remove!.click());
    await settle();
  }
  const edited = readPlanDraftEnvelope(sessionStorage);
  expect(edited).toMatchObject({
    legacy: true, savedAt: null, draft: { stops: [{ venueId: "venue-a", venueName: "Pub A" }], routeReference: null },
  });
  expect(edited?.draft.provisionalStop).toBeUndefined();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(route);
  await remountComposer();
  expect(document.querySelector('[data-result="true"]')).not.toBeNull();
  expect(lockButton().getAttribute("aria-disabled")).toBe("true");
  await attemptRouteSave();
});

it("drops the provisional marker after adding another stop", async () => {
  const { advance, routeV1, routeV2 } = await seedLaterMapAcceptance("v2");
  await remountComposer();
  advance(CLIENT_PROOF_LIFETIME + 2000);
  await editInput("#plan-title", "Our provisional request");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.provisionalStop).toBe(true);
  advance(CLIENT_PROOF_LIFETIME + 3000);
  await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent === "Add more pubs")?.click(); });
  await act(async () => action("Add another stop").click());
  await settle();
  const edited = readPlanDraftEnvelope(sessionStorage)?.draft;
  expect(edited?.stops).toHaveLength(2);
  expect(edited?.provisionalStop).toBeUndefined();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);
  expectNoRouteSave();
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

it("keeps an expired route after the older Session V2 expires following a partial title save", async () => {
  const fixture = await saveCorrelatedRouteBeforeProofExpiry();
  const sessionExpiresAt = Date.parse(readPlanDraftEnvelope(sessionStorage)!.expiresAt!);
  const intakeExpiresAt = Date.parse(readPlanIntakeDraftWithMetadata(localStorage)!.expiresAt);
  fixture.advance(fixture.proofExpiresAt - T0 + 1);
  await remountComposer();
  await expectExpiredCorrelatedPreview();
  vi.stubGlobal("sessionStorage", fixture.session);
  rejectSessionRecordWrites([PLAN_DRAFT_V2_KEY]);
  fixture.advance(fixture.proofExpiresAt - T0 + 2000);
  await editInput("#plan-title", "Our later night");
  expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
  const metadataV1 = sessionStorage.getItem(PLAN_DRAFT_KEY)!;
  expect(JSON.parse(metadataV1)).toMatchObject({
    title: "Our later night", routeReference: { savedAt: fixture.savedAt, operationKey: fixture.operationKey },
  });
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(fixture.sessionV2);
  expectOriginalExpiredRouteRecords(fixture);

  const inBetween = sessionExpiresAt + 1;
  expect(inBetween).toBeLessThan(intakeExpiresAt);
  fixture.advance(inBetween - T0);
  await remountComposer();
  expect(Date.now()).toBeLessThan(intakeExpiresAt);
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    legacy: true, savedAt: null, expiresAt: null, draft: { title: "Our later night" },
  });
  expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Our later night");
  expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
  await expectExpiredCorrelatedPreview();
  await attemptRouteSave();
  expect(document.body.textContent).toContain("Refresh the route before locking it in. Your previous preview is still safe.");
  expectOriginalExpiredRouteRecords(fixture);
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(metadataV1);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(fixture.sessionV2);
  expect(document.body.textContent).toContain("Your latest description could not be restored. Enter it again.");
  expect(action("Regenerate route").disabled).toBe(false);

  vi.stubGlobal("sessionStorage", fixture.session);
  const secondEditTime = sessionExpiresAt + 500;
  expect(secondEditTime).toBeLessThan(intakeExpiresAt);
  fixture.advance(secondEditTime - T0);
  await editInput("#plan-title", "Our saved title");
  const saved = readPlanDraftEnvelope(sessionStorage);
  expect(saved).toMatchObject({
    legacy: false, savedAt: new Date(secondEditTime).toISOString(), draft: {
      title: "Our saved title", conciergeQuery: "", requestedStopCount: 3, requestedStopCountSource: "text",
      routeReference: { savedAt: fixture.savedAt, operationKey: fixture.operationKey },
      requestIntake: { answers: { area: "clapham", stopCount: 3, stopCountSource: "text" } },
    },
  });
  expect(JSON.parse(sessionStorage.getItem(PLAN_DRAFT_KEY)!)).toEqual(saved?.draft);
  expect(document.body.textContent).not.toContain("Your plan details could not be saved on this device");
  expectOriginalExpiredRouteRecords(fixture);
  await expectExpiredCorrelatedPreview();

  await editInput("#plan-time", "2026-11-04T19:00");
  expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).toBe("2026-11-04T19:00");
  const refreshed = {
    ...generatedProofFixture(3), grounded: true, operationKey: "post-expiry-refresh",
    groundingProof: `${btoa(JSON.stringify({ v: 1, expiresAt: Date.now() + 2 * 60 * 60 * 1000 }))}.refresh-test-signature`,
  };
  fetchMock.mockImplementation(async (input) => Response.json(
    String(input).includes("/api/plans/generate") ? refreshed : [],
  ));
  await act(async () => action("Regenerate route").click());
  await settle();
  const generations = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate"));
  expect(generations).toHaveLength(2);
  const sent = JSON.parse(String(generations[1]![1]?.body));
  expect(sent).toMatchObject({
    context: { nightArea: "clapham", stopCount: 3 },
    intake: { area: { kind: "night-patch", id: "clapham" } },
    planStartIso: "2026-11-04T19:00:00.000Z",
  });
  expect(sent).not.toHaveProperty("query");
  expect(sent).not.toHaveProperty("anchor");
  expect(document.querySelector("#plan-route-stale-title")).toBeNull();
  expect(readPlanRouteDraftEnvelope(localStorage)?.value).toMatchObject({
    operationKey: refreshed.operationKey, groundingProof: refreshed.groundingProof, routeStale: false,
  });
  expectNoRouteSave();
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
