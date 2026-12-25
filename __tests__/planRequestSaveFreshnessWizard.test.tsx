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
import { PLAN_INTAKE_STORAGE_KEY, readPlanIntakeDraftWithMetadata, reopenPlanIntakeStep, writePlanIntakeDraft } from "@/lib/planIntake";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, readPlanRouteDraftEnvelope } from "@/lib/planRouteDraft";
import { inferNightContext } from "@/lib/nightPlanning";
import { transferGeneratedRouteToDraft } from "@/lib/mapRouteTransfer";
import { registerPlanSaveSuite, CLEAR_REQUEST, SOHO_REQUEST, T0, action, attemptRouteSave, blockStorageWrites, editInput, expectLegacyWizardGenerationInputs, expectRequestField, fetchMock, generatedProofFixture, mountComposer, openTune, pinClock, reconciledGenerationContext, rejectSessionRecordWrites, remountComposer, saveRoute, seedAutomaticName, seedCorrelatedLegacyWizardRequest, seedReadableBlankHostRequest, seedTuneRoute, sortAgainFromTune } from "./helpers/planRequestSaveHarness";

registerPlanSaveSuite(authSeedFixture);

it.each([false, true])("preserves Session-only wizard step state and inputs, reopened: %s", async (reopened) => {
  const advance = pinClock();
  seedCorrelatedLegacyWizardRequest();
  const intake = readPlanIntakeDraftWithMetadata(localStorage)!.draft;
  const requestIntake = reopened ? reopenPlanIntakeStep(intake, "group-size") : intake;
  const draft = readPlanDraftEnvelope(sessionStorage)!.draft;
  expect(writePlanDraftEnvelope({ ...draft, requestIntake,
    explicitNightContext: { zeroProof: true, drinkCategory: null },
  }, "manual", sessionStorage, T0)).toMatchObject({ v1: true, v2: true });
  const before = readPlanDraftEnvelope(sessionStorage)!;
  expect(before.draft.requestIntake?.answers.groupSize).toBe(6);
  localStorage.removeItem(PLAN_INTAKE_STORAGE_KEY);
  blockStorageWrites("localStorage");
  for (let turn = 0; turn <= 1; turn += 1) {
    advance(turn * 1000);
    if (turn === 0) await mountComposer();
    else await remountComposer();
    const stored = readPlanDraftEnvelope(sessionStorage)!;
    expect.soft(stored.draft.requestIntake, "The saved input must retain its own valid step state and answers").toEqual(before.draft.requestIntake);
    expect.soft(stored.savedAt, "Restoring the same input is not a new edit").toBe(before.savedAt);
  }
  await openTune();
  expect.soft(document.querySelector<HTMLInputElement>("#plan-context-people")?.value).toBe("6");
  await expectLegacyWizardGenerationInputs();
});

it.each(["v1", "v2"].flatMap((format) => ["title"].map((field) => ({ format, field }))))(
  "restores a genuine $field edit and wizard inputs from only readable $format",
  async ({ format, field }) => {
    const advance = pinClock();
    seedCorrelatedLegacyWizardRequest();
    blockStorageWrites("localStorage");
    const survivingKey = format === "v1" ? "pubmaxx:plan-draft:v1" : "pubmax:plan-draft:v2";
    const blockedKey = format === "v1" ? "pubmax:plan-draft:v2" : "pubmaxx:plan-draft:v1";
    rejectSessionRecordWrites([blockedKey]);
    await mountComposer();
    advance(1000);
    const value = field === "title" ? "Our next night" : "Alex";
    await editInput(field === "title" ? "#plan-title" : "#plan-name", value);
    const written = JSON.parse(sessionStorage.getItem(survivingKey)!);
    const storedDraft = written.draft ?? written;
    expect(storedDraft.requestIntake.answers.groupSize).toBe(6);
    expect(storedDraft[field === "title" ? "title" : "creatorName"]).toBe(value);
    sessionStorage.removeItem(blockedKey);
    localStorage.removeItem(PLAN_INTAKE_STORAGE_KEY);
    advance(2000);
    await remountComposer();
    const remaining = readPlanDraftEnvelope(sessionStorage)!;
    if (format === "v1") {
      expect(remaining.legacy).toBe(true);
      expect(remaining.savedAt).toBeNull();
    }
    await attemptRouteSave();
    await openTune();
    expect.soft(document.querySelector<HTMLInputElement>("#plan-context-people")?.value).toBe("6");
    await expectLegacyWizardGenerationInputs();
  },
);

it.each(([3, 5] as const).flatMap((stopCount) => (["none", "title", "description"] as const).map((field) => ({ stopCount, field }))))(
  "retains accepted generation after an actual request edit round trip: $field / $stopCount stops",
  async ({ field, stopCount }) => {
    const advance = pinClock();
    seedReadableBlankHostRequest();
    const base = readPlanDraftEnvelope(sessionStorage)!;
    const context = { ...inferNightContext("Clapham tonight").context, stopCount, groupSize: 6,
      budget: "value" as const, budgetLimitPence: 3500, accessibility: ["step-free"], zeroProof: false, drinkCategory: null };
    const original = { ...generatedProofFixture(3), inferredContext: context,
      stops: [...generatedProofFixture(3).stops, ...(stopCount === 5 ? [
        { venueId: "venue-d", venueName: "Pub D" }, { venueId: "venue-e", venueName: "Pub E" },
      ] : [])] };
    const requestIntake = { ...base.draft.requestIntake!, answers: { ...base.draft.requestIntake!.answers, stopCount } };
    expect(transferGeneratedRouteToDraft(original, localStorage, "plan-generated", T0)).toBe(true);
    expect(writePlanDraftEnvelope({ ...base.draft, creatorName: "Captain", requestedStopCount: stopCount,
      requestedStopCountSource: "picker", requestIntake,
      stops: original.stops.map((stop, index) => ({ key: index + 1, ...stop })),
    }, "manual", sessionStorage, T0)).toMatchObject({ v1: true, v2: true });
    expect(writePlanIntakeDraft(requestIntake, localStorage, T0, base.draft.routeReference, {})).toBe(true);
    const initial = readPlanDraftEnvelope(sessionStorage)!;
    const replacement = { ...original,
      operationKey: "request-round-trip-generation", groundingProof: generatedProofFixture(3).groundingProof.replace("test-only-signature", "round-trip-private-signature") };
    fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
      String(input).includes("/api/plans/generate") ? replacement : [],
    ), { status: 200, headers: { "content-type": "application/json" } }));
    await mountComposer();
    if (field === "title") {
      advance(1000);
      await editInput("#plan-title", "Our next night");
      advance(2000);
      await editInput("#plan-title", initial.draft.title);
    }
    await openTune();
    if (field === "description") {
      advance(1000);
      await editInput("#plan-concierge-query", "Quiet in Clapham tonight");
      advance(2000);
      await editInput("#plan-concierge-query", initial.draft.conciergeQuery);
    }
    advance(3000);
    await sortAgainFromTune();
    const accepted = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
    const saved = readPlanDraftEnvelope(sessionStorage)!;
    expect(accepted).toMatchObject({ savedAt: "2026-11-03T12:00:03.000Z", createOperationKey: replacement.operationKey, groundingProof: replacement.groundingProof });
    expect(saved.draft.routeReference).toEqual({ savedAt: accepted.savedAt, operationKey: replacement.operationKey });
    expect.soft(Date.parse(saved.savedAt!), "A request binding cannot predate its newly accepted generation").toBeGreaterThanOrEqual(Date.parse(accepted.savedAt));
    expect(readPlanIntakeDraftWithMetadata()?.savedAt).toBe(saved.savedAt);
    advance(4000);
    await remountComposer();
    expect(document.querySelectorAll(".planStop__name")).toHaveLength(stopCount);
    expect.soft(document.querySelector<HTMLInputElement>("#plan-title")?.value, "Accepting a new generation must preserve the owning request title").toBe(initial.draft.title);
    expect.soft(document.body.textContent, "The signed-in handle owns the invite").toContain("Shown on the invite as @Captain");
    expect.soft(readPlanDraftEnvelope(sessionStorage)?.draft.requestIntake, "Reload must retain the actual inputs that own the accepted generation").toEqual(initial.draft.requestIntake);
    expect((await saveRoute()).groundingProof).toBe(replacement.groundingProof);
    await openTune();
    expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe(String(stopCount));
    advance(5000);
    await sortAgainFromTune();
    expect(reconciledGenerationContext().stopCount, "The real parser/reconciler must receive the same requested count after accepted-route recovery").toBe(stopCount);
  },
);

it("keeps a typed description and two selected stops with the original expiry after reload", async () => {
  const advance = pinClock();
  await mountComposer();
  await editInput("#plan-describe-first-query", SOHO_REQUEST);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ conciergeQuery: SOHO_REQUEST, stops: [] });
  advance(1000);
  await act(async () => action("2").click());
  await settle();
  const before = readPlanDraftEnvelope(sessionStorage)!;
  const raw = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
  const intake = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
  expect(before.draft).toMatchObject({ requestedStopCount: 2, requestedStopCountSource: "picker" });
  expect(document.body.textContent).not.toContain("could not be saved");

  advance(5000);
  await remountComposer();
  expectRequestField("#plan-describe-first-query", SOHO_REQUEST, "Plan it");
  expect(action("2").getAttribute("aria-pressed")).toBe("true");
  expect(readPlanDraftEnvelope(sessionStorage)).toEqual(before);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(raw);
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intake);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBeNull();
});

it("does not carry an automatic host name to the next account when the request is reopened", async () => {
  pinClock();
  seedAutomaticName("account-handle");
  await mountComposer();
  await editInput("#plan-describe-first-query", SOHO_REQUEST);
  authSeedFixture.user = { id: "other-test-account" };
  authSeedFixture.handle = "Alex";
  await remountComposer();
  await act(async () => action("Step by step").click());
  await settle();
  await act(async () => action("Describe instead").click());
  await settle();
  expect(document.body.textContent).toContain("Shown on the invite as @Alex");
  expect(document.querySelector<HTMLInputElement>("#plan-concierge-query")?.value).toBe(SOHO_REQUEST);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.creatorName).toBe("");
});

it("keeps an untouched revocation and can then generate a new route", async () => {
  const advance = pinClock();
  seedTuneRoute("plan-generated");
  const routeV1 = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
  advance(1000);
  expect(writePlanDraftEnvelope(CLEAR_REQUEST, "manual", sessionStorage, T0 + 1000)).toMatchObject({ v1: true, v2: true });
  advance(2000);
  await mountComposer();
  expectRequestField("#plan-describe-first-query", "", "Plan it");
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: new Date(T0 + 1000).toISOString(), draft: { routeReference: null },
  });
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);

  await editInput("#plan-describe-first-query", "One pub in Clapham tonight");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeNull();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
  advance(3000);
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
    String(input).includes("/api/plans/generate") ? generatedProofFixture() : [],
  ), { status: 200, headers: { "content-type": "application/json" } }));
  await act(async () => action("Plan it").click());
  await settle();
  expect(document.querySelector("[data-result='true']")).not.toBeNull();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toMatchObject({
    savedAt: new Date(T0 + 3000).toISOString(), operationKey: "proof-operation",
  });
  advance(4000);
  await remountComposer();
  expect(document.querySelector("[data-result='true']")).not.toBeNull();
  expect(document.body.textContent).toContain("Pub A");
});

it("restores a newly generated route when session writes leave the older request in place", async () => {
  const advance = pinClock();
  await mountComposer();
  advance(1000);
  const query = "One pub in Clapham tonight";
  await editInput("#plan-describe-first-query", query);
  const request = readPlanDraftEnvelope(sessionStorage);
  expect(request).toMatchObject({
    savedAt: new Date(T0 + 1000).toISOString(), draft: { conciergeQuery: query, stops: [] },
  });
  const sessionV1 = sessionStorage.getItem(PLAN_DRAFT_KEY);
  const sessionV2 = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
  blockStorageWrites("sessionStorage");

  const generated = generatedProofFixture();
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
    String(input).includes("/api/plans/generate") ? generated : [],
  ), { status: 200, headers: { "content-type": "application/json" } }));
  advance(2000);
  await act(async () => action("Plan it").click());
  await settle();
  expect(document.querySelector("[data-result='true']")).not.toBeNull();
  const savedAt = new Date(T0 + 2000).toISOString();
  expect(readPlanRouteDraftEnvelope(localStorage)).toMatchObject({
    savedAt, value: { operationKey: generated.operationKey, groundingProof: generated.groundingProof },
  });
  expect(readPlanIntakeDraftWithMetadata(localStorage)).toMatchObject({
    savedAt, routeReference: { savedAt, operationKey: generated.operationKey },
  });
  expect(readPlanDraftEnvelope(sessionStorage)).toEqual(request);

  advance(3000);
  await remountComposer();
  expect(document.querySelector("[data-result='true']")).not.toBeNull();
  expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
  expect(document.querySelector(".planComposer__routeStale")).toBeNull();
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(sessionV1);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(sessionV2);
  expect(await saveRoute()).toMatchObject({ groundingProof: generated.groundingProof });
});
