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
import { createPlanIntakeDraft, PLAN_INTAKE_STORAGE_KEY, readPlanIntakeDraftWithMetadata, skipRemainingPlanIntake, writePlanIntakeDraft } from "@/lib/planIntake";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY } from "@/lib/planRouteDraft";
import { inferNightContext } from "@/lib/nightPlanning";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { registerPlanSaveSuite, GENERATED, START, T0, action, attemptRouteSave, blockStorageWrites, chooseFiveStops, cosmeticContextChoices, editInput, editTuneControl, fetchMock, generateFromDescription, generateProofRoute, generatedProofFixture, mountComposer, openTune, pinClock, reconciledGenerationContext, rejectRouteWrites, rejectSessionRecordWrites, remountComposer, saveMatrixExpectedValue, saveMatrixFields, saveMatrixModes, saveMatrixPublicReads, saveMatrixSelector, sortAgainFromTune } from "./helpers/planRequestSaveHarness";

registerPlanSaveSuite(authSeedFixture);

it.each([
  { format: "v2", expired: false }, { format: "v2", expired: true },
  { format: "v1", expired: false }, { format: "v1", expired: true },
  { format: "v2-only", expired: false }, { format: "v2-only", expired: true },
].flatMap((condition) => [false, true].map((localRoute) => ({ ...condition, localRoute }))))(
  "preserves known revocation in $format when acceptance expiry is $expired, local route: $localRoute",
  async ({ format, expired, localRoute }) => {
    const advance = pinClock();
    if (!localRoute) blockStorageWrites("localStorage");
    await generateProofRoute();
    if (localRoute) blockStorageWrites("localStorage");
    const draft = readPlanDraftEnvelope(sessionStorage)!.draft;
    writePlanDraftEnvelope({ ...draft, acceptedAnchor: {
      venueId: "venue-a", source: "map-search", cityId: "london", acceptedArea: null, startsAt: null,
      expiresAt: new Date(T0 + 60_000).toISOString(),
    } }, "planning-intent", sessionStorage, T0);
    sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query: "One pub in Clapham tonight" }));
    advance(1000);
    await remountComposer();
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeNull();
    if (format === "v1") sessionStorage.removeItem("pubmax:plan-draft:v2");
    if (format === "v2-only") sessionStorage.removeItem("pubmaxx:plan-draft:v1");
    blockStorageWrites("sessionStorage");
    advance(expired ? 61_000 : 2000);
    for (let reload = 0; reload < 2; reload += 1) {
      await remountComposer();
      await editInput("#plan-title", "Our next night");
      await attemptRouteSave();
      expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeNull();
      expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
      if (expired) expect(readPlanDraftEnvelope(sessionStorage)?.draft.acceptedAnchor).toBeUndefined();
    }
  },
);

it.each([
  { savedCount: 3, intakeWritable: false, warning: true },
  { savedCount: 3, intakeWritable: true, warning: false },
  { savedCount: undefined, intakeWritable: false, warning: false },
] as const)("reports the unsaved part of a same-text Ask ($savedCount / local writes $intakeWritable)", async ({
  savedCount, intakeWritable, warning,
}) => {
  const advance = pinClock();
  const query = "Quiet in Clapham tonight";
  const completed = skipRemainingPlanIntake(createPlanIntakeDraft());
  const intake = { ...completed, answers: { ...completed.answers, stopCount: savedCount } };
  expect(writePlanIntakeDraft(intake, localStorage, T0, null, {})).toBe(true);
  expect(writePlanDraftEnvelope({
    title: "Night", creatorName: "Captain", startTime: START, conciergeQuery: query,
    stops: [], requestedStopCount: savedCount, requestIntake: intake, routeReference: null, explicitNightContext: {},
  }, "manual", sessionStorage, T0)).toMatchObject({ v1: true, v2: true });
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.stopCount).toBe(savedCount);
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.stopCountSource).toBeUndefined();
  const sessionV1 = sessionStorage.getItem(PLAN_DRAFT_KEY);
  const sessionV2 = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
  const localBefore = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);

  sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query }));
  blockStorageWrites("sessionStorage");
  if (!intakeWritable) blockStorageWrites("localStorage");
  advance(1000);
  await mountComposer();
  expect(sessionStorage.getItem(ASK_PLAN_DRAFT_STORAGE_KEY)).toBeNull();
  expect(document.querySelector<HTMLInputElement>("#plan-concierge-query")?.value).toBe(query);
  expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans/generate")).toHaveLength(0);
  const notice = "Your changes could not be saved on this device. Keep this page open to keep them.";
  if (warning) expect(document.body.textContent).toContain(notice);
  else if (intakeWritable) expect(document.body.textContent).toContain("Your description could not be saved");
  else expect(document.body.textContent).not.toContain("could not be saved");
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(sessionV1);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(sessionV2);
  if (intakeWritable) {
    const saved = readPlanIntakeDraftWithMetadata(localStorage);
    expect(saved?.savedAt).toBe("2026-11-03T12:00:01.000Z");
    expect(saved?.draft.answers.stopCount).toBeUndefined();
    advance(2000);
    await remountComposer();
    expect(document.querySelector<HTMLInputElement>("#plan-concierge-query")?.value).toBe("");
    expect(document.body.textContent).toContain("Your latest description could not be restored");
    expect(readPlanIntakeDraftWithMetadata(localStorage)?.savedAt).toBe(saved?.savedAt);
    expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(sessionV2);
  } else {
    expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(localBefore);
  }
});

it.each([
  { blockedKey: PLAN_DRAFT_KEY, finalCount: 5 },
  { blockedKey: PLAN_DRAFT_V2_KEY, finalCount: 5 },
  { blockedKey: PLAN_DRAFT_V2_KEY, finalCount: 3 },
] as const)("warns when split Session loses requested count or ownership ($blockedKey / $finalCount)", async ({
  blockedKey, finalCount,
}) => {
  const advance = pinClock();
  const completed = skipRemainingPlanIntake(createPlanIntakeDraft());
  const intake = { ...completed, answers: { ...completed.answers, stopCount: 3 as const } };
  expect(writePlanIntakeDraft(intake, localStorage, T0, null, {})).toBe(true);
  expect(writePlanDraftEnvelope({
    title: "Night", creatorName: "Captain", startTime: START, conciergeQuery: "",
    stops: [], requestedStopCount: 3, requestIntake: intake, routeReference: null, explicitNightContext: {},
  }, "manual", sessionStorage, T0)).toMatchObject({ v1: true, v2: true });
  const blockedBefore = sessionStorage.getItem(blockedKey);
  const writableKey = blockedKey === PLAN_DRAFT_KEY ? PLAN_DRAFT_V2_KEY : PLAN_DRAFT_KEY;
  rejectSessionRecordWrites([blockedKey]);
  await mountComposer();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("3");

  advance(1000);
  await editTuneControl("stops", "5");
  if (finalCount === 3) {
    advance(1500);
    await editTuneControl("stops", "3");
  }
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe(String(finalCount));
  expect(document.body.textContent).toContain("Your plan details could not be saved");
  const written = JSON.parse(sessionStorage.getItem(writableKey)!);
  expect(written.draft ?? written).toMatchObject({ requestedStopCount: finalCount, requestedStopCountSource: "picker" });
  expect(sessionStorage.getItem(blockedKey)).toBe(blockedBefore);
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers)
    .toMatchObject({ stopCount: finalCount, stopCountSource: "picker" });

  advance(2000);
  await remountComposer();
  expect(action("3").getAttribute("aria-pressed")).toBe("true");
  expect(sessionStorage.getItem(blockedKey)).toBe(blockedBefore);
  if (finalCount === 3) {
    await editInput("#plan-describe-first-query", "One pub in Clapham tonight");
    expect(action("1").getAttribute("aria-pressed")).toBe("true");
  }
});

it.each(saveMatrixFields.flatMap((field) => saveMatrixModes.map((mode) => ({ field, mode }))))(
  "public recovery matrix $field / $mode",
  async ({ field, mode }) => {
    const advance = pinClock();
    const completed = skipRemainingPlanIntake(createPlanIntakeDraft());
    const preset = field === "time-preset";
    const intake = {
      ...completed,
      skippedSteps: preset ? completed.skippedSteps.filter((step) => step !== "time-window") : completed.skippedSteps,
      answers: { ...completed.answers, stopCount: 3 as const, stopCountSource: "picker" as const,
        ...(preset ? { timeWindow: "evening" as const, exactStartIso: "2026-11-03T19:00:00.000Z" } : {}) },
    };
    expect(writePlanIntakeDraft(intake, localStorage, T0)).toBe(true);
    const validSession = mode.endsWith("valid");
    if (validSession) {
      expect(writePlanDraftEnvelope({
        title: "Initial night", creatorName: "Initial host", startTime: START,
        conciergeQuery: "", requestedStopCount: 3, requestedStopCountSource: "picker", routeReference: null,
        stops: [{ key: 1, venueId: "venue-a", venueName: "Pub A" }],
      }, "manual", sessionStorage, T0)).toMatchObject({ v1: true, v2: true });
    }
    if (mode === "intake-only-empty") blockStorageWrites("sessionStorage");
    if (mode === "session-only-valid") rejectRouteWrites([PLAN_INTAKE_STORAGE_KEY]);
    if (mode === "neither-empty" || mode === "neither-valid") {
      blockStorageWrites("localStorage");
      blockStorageWrites("sessionStorage");
    }
    await mountComposer();
    advance(1000);
    const selector = saveMatrixSelector(field);
    const value = saveMatrixExpectedValue(field);
    expect(document.querySelector<HTMLInputElement | HTMLSelectElement>(selector), "Field is editable before stops, or in the valid Session control").not.toBeNull();
    if (field === "count") {
      await act(async () => {
        const select = document.querySelector<HTMLSelectElement>(selector)!;
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await settle();
    } else await editInput(selector, value);
    expect(document.querySelector<HTMLInputElement | HTMLSelectElement>(selector)?.value).toBe(value);
    const notice = [...document.querySelectorAll("[role='alert']")].map((el) => el.textContent).join(" ");
    const warned = notice.includes("could not be saved");
    const reads = saveMatrixPublicReads(field);
    await remountComposer();
    if (!document.querySelector(selector) && (field === "count" || field === "description")) await openTune();
    const restoredValue = document.querySelector<HTMLInputElement | HTMLSelectElement>(selector)?.value;
    const restored = restoredValue === value;
    const expectedRestoration = mode === "both-valid" || mode === "session-only-valid"
      || (mode === "intake-only-empty" && (field === "count" || field === "time-preset"));
    expect.soft(restored, "Actual mounted reload must preserve every field supported by a successful reader").toBe(expectedRestoration);
    expect.soft(reads.intakeCarriesEdit || reads.sessionCarriesEdit, "Public readers must carry an edit that reload restores").toBe(restored);
    expect.soft(warned, "The warning must describe an edit actually lost on reload").toBe(!restored);
  },
);

it.each([
  { lane: "v1-only", routeAvailable: true },
  { lane: "v1-only", routeAvailable: false },
  { lane: "v2-only", routeAvailable: true },
  { lane: "both", routeAvailable: true },
])("retains five requested stops through $lane with route available: $routeAvailable", async ({ lane, routeAvailable }) => {
  const advance = pinClock();
  const generated = {
    ...generatedProofFixture(3), inferredContext: { ...GENERATED.inferredContext, stopCount: 5 },
    stops: [
      { venueId: "venue-a", venueName: "Pub A" }, { venueId: "venue-b", venueName: "Pub B" },
      { venueId: "venue-c", venueName: "Pub C" }, { venueId: "venue-d", venueName: "Pub D" },
      { venueId: "venue-e", venueName: "Pub E" },
    ],
  };
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
    String(input).includes("/api/plans/generate") ? generated : [],
  ), { status: 200, headers: { "content-type": "application/json" } }));
  if (lane === "v1-only") rejectSessionRecordWrites(["pubmax:plan-draft:v2"]);
  if (lane === "v2-only") rejectSessionRecordWrites(["pubmaxx:plan-draft:v1"]);
  rejectRouteWrites([PLAN_INTAKE_STORAGE_KEY, ...(routeAvailable ? [] : [PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY])]);
  await mountComposer();
  await chooseFiveStops();
  await editInput("#plan-describe-first-query", "Clapham tonight");
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Plan it")!.click());
  await settle();
  await act(async () => { await vi.waitFor(() => expect(document.querySelectorAll(".planStop__name")).toHaveLength(5)); });
  const saved = readPlanDraftEnvelope(sessionStorage);
  expect(saved?.draft.requestedStopCount).toBe(5);
  if (lane === "v1-only") expect(saved).toMatchObject({ legacy: true, savedAt: null });
  expect(readPlanIntakeDraftWithMetadata(localStorage)).toBeNull();
  advance(1000);
  await remountComposer();
  expect(document.querySelectorAll(".planStop__name")).toHaveLength(5);
  expect(document.body.textContent).toContain("Shown on the invite as @Captain");
  if (lane === "v1-only") {
    expect(readPlanDraftEnvelope(sessionStorage)?.savedAt).toBeNull();
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCountSource).toBe("picker");
    await editInput("#plan-title", "Our five pubs");
    await act(async () => { document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit(); });
    await settle();
    expect.soft(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans"), "Legacy freshness must remain UNKNOWN even after a title edit").toHaveLength(0);
  }
  if (!document.querySelector("#plan-context-stops")) await openTune();
  const selected = document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value;
  expect.soft(selected, "Request recovery is independent of legacy route authority").toBe("5");
  advance(2000);
  if (document.querySelector("[role='dialog']")) await sortAgainFromTune();
  else {
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Make a plan")!.click());
    await settle();
  }
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  const request = JSON.parse(String(post[1]?.body));
  const reconciled = reconciledGenerationContext();
  expect.soft(request.context.stopCount).toBe(5);
  expect(request.query).toBe("Clapham tonight");
  expect(reconciled.stopCount).toBe(5);
});

it.each(cosmeticContextChoices.flatMap((choice) => ["title"].map((cosmetic) => ({ ...choice, cosmetic }))))(
  "keeps explicit Tune $id=$value after a later cosmetic $cosmetic edit",
  async ({ id, value, context, cosmetic }) => {
    const advance = pinClock();
    const query = id === "area" ? "Tonight for 4, under £45 each, wine with friends"
      : "Clapham tonight for 4, under £45 each, wine with friends";
    const initialContext = { ...inferNightContext(query).context, nightArea: "clapham" as const, stopCount: 3 };
    expect(initialContext).toMatchObject({ groupSize: 4, budgetLimitPence: 4500, drinkCategory: "wine", zeroProof: false });
    const generated = { ...generatedProofFixture(3), inferredContext: initialContext };
    fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
      String(input).includes("/api/plans/generate") ? generated : [],
    ), { status: 200, headers: { "content-type": "application/json" } }));
    await generateFromDescription(query);
    await openTune();
    advance(1000);
    await editTuneControl(id, value);
    expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({ explicitNightContext: context });
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
    advance(2000);
    await editInput(cosmetic === "title" ? "#plan-title" : "#plan-name", cosmetic === "title" ? "Our next night" : "Alex");
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({ savedAt: "2026-11-03T12:00:02.000Z", draft: { routeReference: null } });
    expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({ savedAt: "2026-11-03T12:00:01.000Z", explicitNightContext: context });
    advance(3000);
    await remountComposer();
    expect.soft(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!).savedAt,
      "A cosmetic request edit must not redate unchanged preview candidates").toBe("2026-11-03T12:00:01.000Z");
    await openTune();
    const selected = document.querySelector<HTMLInputElement | HTMLSelectElement>(`#plan-context-${id}`)?.value;
    expect.soft(selected, "A cosmetic edit must not discard an actual Tune choice").toBe(value);
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeNull();
    await sortAgainFromTune();
    const reconciled = reconciledGenerationContext();
    expect(reconciled).toMatchObject(context);
  },
);

it.each(["both", "session", "intake", "neither"] as const)(
  "keeps request-owned drink choices through partial writes: %s",
  async (available) => {
    const advance = pinClock();
    const generated = { ...generatedProofFixture(3), inferredContext: inferNightContext("Clapham tonight, wine with friends").context };
    fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
      String(input).includes("/api/plans/generate") ? generated : [],
    ), { status: 200, headers: { "content-type": "application/json" } }));
    await generateFromDescription("Clapham tonight, wine with friends");
    await openTune();
    const session = available === "intake" || available === "neither" ? blockStorageWrites("sessionStorage") : sessionStorage;
    const local = available === "session" || available === "neither" ? blockStorageWrites("localStorage") : localStorage;
    advance(1000);
    await editTuneControl("zero-proof", "zero-proof");
    expect(document.querySelector<HTMLSelectElement>("#plan-context-zero-proof")?.value).toBe("zero-proof");
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    advance(2000);
    await editInput("#plan-title", "Our alcohol-free evening");
    const sessionInputs = readPlanDraftEnvelope(session)?.draft.explicitNightContext;
    const intakeInputs = readPlanIntakeDraftWithMetadata(local)?.explicitNightContext;
    if (available === "both" || available === "session") expect(sessionInputs).toMatchObject({ zeroProof: true, drinkCategory: null });
    if (available === "both" || available === "intake") expect(intakeInputs).toMatchObject({ zeroProof: true, drinkCategory: null });
    if (available === "neither") expect(document.body.textContent).toContain("could not be saved");
    for (let reload = 0; reload < 2; reload += 1) {
      advance(3000 + reload * 1000);
      await remountComposer();
      await openTune();
      expect(document.querySelector<HTMLSelectElement>("#plan-context-zero-proof")?.value).toBe(available === "neither" ? "wine" : "zero-proof");
      if (available !== "neither") expect(document.querySelector<HTMLButtonElement>(".planComposer__submit")?.getAttribute("aria-disabled")).toBe("true");
    }
    await sortAgainFromTune();
    expect(reconciledGenerationContext()).toMatchObject({ zeroProof: available !== "neither", drinkCategory: available === "neither" ? "wine" : null });
  },
);
