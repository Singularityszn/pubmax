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
import PlanComposer from "@/components/plan/PlanComposer";
import { settlePlanComposer as settle } from "./helpers/planComposerHarness";
import { createPlanIntakeDraft, PLAN_INTAKE_STORAGE_KEY, readPlanIntakeDraftWithMetadata, reopenPlanIntakeStep, writePlanIntakeDraft } from "@/lib/planIntake";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, readPlanRouteDraftEnvelope, reconcilePlanRouteDrafts } from "@/lib/planRouteDraft";
import { inferNightContext } from "@/lib/nightPlanning";
import { transferGeneratedRouteToDraft } from "@/lib/mapRouteTransfer";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { writePlanningIntent } from "@/lib/planningIntent";
import { writeRememberedArea } from "@/lib/nightPatches";
import { registerPlanSaveSuite, CLEAR_REQUEST, REQUEST_FIELDS, SOHO_REQUEST, T0, action, attemptRouteSave, blockStorageWrites, chooseFiveStops, editInput, editTuneControl, expectLegacyWizardGenerationInputs, expectRequestField, fetchMock, generateProofRoute, generatedProofFixture, mountComposer, openTune, pinClock, reconciledGenerationContext, rejectRouteWrites, rejectSessionRecordWrites, remountComposer, root, saveRoute, seedAutomaticName, seedCorrelatedLegacyWizardRequest, seedReadableBlankHostRequest, seedTuneRoute, sortAgainFromTune } from "./helpers/planRequestSaveHarness";

registerPlanSaveSuite(authSeedFixture);

it.each(["v1-only", "v2-only"] as const)("preserves a readable explicit empty-map candidate across untouched conflicting %s reloads", async (format) => {
  const advance = pinClock();
  await generateProofRoute(3);
  await openTune();
  advance(1000);
  await editTuneControl("budget", "value");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle();
  const survivingKey = format === "v1-only" ? "pubmaxx:plan-draft:v1" : "pubmax:plan-draft:v2";
  rejectSessionRecordWrites([format === "v1-only" ? "pubmax:plan-draft:v2" : "pubmaxx:plan-draft:v1"]);
  rejectRouteWrites([PLAN_INTAKE_STORAGE_KEY, PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]);
  sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query: "Clapham tonight, a treat night" }));
  advance(2000);
  await remountComposer();
  const saved = sessionStorage.getItem(survivingKey)!;
  const savedIntake = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
  const savedOther = sessionStorage.getItem(format === "v1-only" ? "pubmax:plan-draft:v2" : "pubmaxx:plan-draft:v1");
  const envelope = JSON.parse(saved);
  const request = envelope.draft ?? envelope;
  expect(request).toMatchObject({ conciergeQuery: "Clapham tonight, a treat night", explicitNightContext: {}, routeReference: null });
  expect(Object.hasOwn(request, "explicitNightContext")).toBe(true);
  for (let turn = 3; turn <= 4; turn += 1) {
    advance(turn * 1000);
    await remountComposer();
    const remaining = JSON.parse(sessionStorage.getItem(survivingKey)!);
    expect.soft(sessionStorage.getItem(survivingKey), "An untouched ambiguous reload must preserve its readable input candidate and writer date").toBe(saved);
    const current = remaining.draft ?? remaining;
    expect.soft(Object.hasOwn(current, "explicitNightContext"), "Known empty input metadata must not become absence through a copy").toBe(true);
    expect.soft(current.explicitNightContext).toEqual({});
    expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(savedIntake);
    expect(sessionStorage.getItem(format === "v1-only" ? "pubmax:plan-draft:v2" : "pubmaxx:plan-draft:v1")).toBe(savedOther);
  }
});

it("preserves correlated legacy wizard answers when only Session receives the migrated map", async () => {
  const advance = pinClock();
  const intakeRecord = seedCorrelatedLegacyWizardRequest();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.explicitNightContext).toBeUndefined();
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.explicitNightContext).toBeUndefined();
  blockStorageWrites("localStorage");
  await mountComposer();
  await openTune();
  expect(document.querySelector<HTMLInputElement>("#plan-context-people")?.value).toBe("6");
  advance(1000);
  await remountComposer();
  await openTune();
  expect(document.querySelector<HTMLInputElement>("#plan-context-people")?.value).toBe("6");
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intakeRecord);
  await expectLegacyWizardGenerationInputs();
});

it.each(["title"] as const)("preserves every legacy wizard input after a real cosmetic %s edit with local writes blocked", async (field) => {
  const advance = pinClock();
  const intakeRecord = seedCorrelatedLegacyWizardRequest();
  blockStorageWrites("localStorage");
  await mountComposer();
  advance(1000);
  await editInput(field === "title" ? "#plan-title" : "#plan-name", field === "title" ? "Our next night" : "Alex");
  expect(readPlanDraftEnvelope(sessionStorage)?.savedAt).toBe("2026-11-03T12:00:01.000Z");
  advance(2000);
  await remountComposer();
  await openTune();
  expect.soft(document.querySelector<HTMLInputElement>("#plan-context-people")?.value).toBe("6");
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intakeRecord);
  await expectLegacyWizardGenerationInputs();
});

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

it("keeps a newer intake written during a passive clock lookup", async () => {
  const advance = pinClock();
  authSeedFixture.identityResolved = false;
  seedReadableBlankHostRequest();
  await mountComposer();
  const local = localStorage;
  const original = readPlanIntakeDraftWithMetadata(local)!;
  const expired = JSON.stringify({ ...JSON.parse(local.getItem(PLAN_INTAKE_STORAGE_KEY)!),
    savedAt: "2026-11-01T12:00:00.000Z", expiresAt: "2026-11-02T12:00:00.000Z" });
  const replacement = { ...original.draft, answers: { ...original.draft.answers, stopCount: 5 as const } };
  let interleavedBytes: string | null = null;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => {
      if (key === PLAN_INTAKE_STORAGE_KEY && interleavedBytes === null) {
        expect(writePlanIntakeDraft(replacement, local, T0 + 1000)).toBe(true);
        interleavedBytes = local.getItem(key);
        return expired;
      }
      return local.getItem(key);
    },
    setItem: local.setItem.bind(local), removeItem: local.removeItem.bind(local), clear: local.clear.bind(local),
    key: local.key.bind(local), get length() { return local.length; },
  } satisfies Storage);
  advance(2000);
  seedAutomaticName("account-handle");
  authSeedFixture.identityResolved = true;
  await act(async () => { root!.render(createElement(PlanComposer)); });
  await settle();
  expect(document.body.textContent).toContain("Shown on the invite as @Sam");
  expect(interleavedBytes).not.toBeNull();
  expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(interleavedBytes);
  expect(readPlanIntakeDraftWithMetadata(local)).toMatchObject({
    savedAt: "2026-11-03T12:00:01.000Z", draft: { answers: { stopCount: 5 } },
  });
});

it.each(["account-handle"] as const)(
  "keeps the partial description warning through late $source and a successful retry",
  async (source) => {
    const advance = pinClock();
    authSeedFixture.identityResolved = false;
    seedReadableBlankHostRequest();
    const query = "Quiet in Clapham tonight";
    const draft = readPlanDraftEnvelope(sessionStorage)!.draft;
    expect(writePlanDraftEnvelope({ ...draft, conciergeQuery: query }, "manual", sessionStorage, T0))
      .toMatchObject({ v1: true, v2: true });
    const oldSession = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
    const writableSession = blockStorageWrites("sessionStorage");
    await mountComposer();
    await openTune();
    expect(document.querySelector("#plan-name")).toBeNull();
    expect(document.querySelector<HTMLInputElement>("#plan-concierge-query")?.value).toBe(query);

    advance(1000);
    await editTuneControl("stops", "5");
    expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers).toMatchObject({ stopCount: 5, stopCountSource: "picker" });
    const warning = "Your description could not be saved";
    expect(document.body.textContent).toContain(warning);

    advance(2000);
    seedAutomaticName(source);
    authSeedFixture.identityResolved = true;
    await act(async () => { root!.render(createElement(PlanComposer)); });
    await settle();
    expect(document.body.textContent).toContain("Shown on the invite as @Sam");
    expect(document.querySelector<HTMLInputElement>("#plan-concierge-query")?.value).toBe(query);
    expect(document.body.textContent).toContain(warning);
    expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(oldSession);
    expect(readPlanIntakeDraftWithMetadata(localStorage)?.savedAt).toBe("2026-11-03T12:00:01.000Z");

    vi.stubGlobal("sessionStorage", writableSession);
    advance(3000);
    await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await settle();
    await editInput("#plan-title", "Our next night");
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      savedAt: "2026-11-03T12:00:03.000Z",
      draft: { title: "Our next night", creatorName: "", conciergeQuery: query,
        requestedStopCount: 5, requestedStopCountSource: "picker" },
    });
    expect(document.body.textContent).not.toContain("could not be saved");
    advance(4000);
    await remountComposer();
    if (!document.querySelector("#plan-context-stops")) await openTune();
    expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("5");
    expect(document.querySelector<HTMLInputElement>("#plan-concierge-query")?.value).toBe(query);
    expect(document.body.textContent).not.toContain("could not be saved");
  },
);

it.each(["account"].flatMap((seed) => ["title", "description"].flatMap((field) => [false, true].map((sessionFails) => ({ seed, field, sessionFails })))))(
  "retains request save truth after $seed name adoption for $field, Session writes fail: $sessionFails",
  async ({ seed, field, sessionFails }) => {
    const advance = pinClock();
    authSeedFixture.identityResolved = false;
    seedReadableBlankHostRequest();
    if (seed === "account") { authSeedFixture.user = { id: "private-test-account" }; authSeedFixture.handle = "Sam"; }

    blockStorageWrites("localStorage");
    if (sessionFails) blockStorageWrites("sessionStorage");
    await mountComposer();
    expect(document.querySelector("#plan-name")).toBeNull();
    expect(document.body.textContent).not.toContain("could not be saved");
    if (field === "description") await openTune();
    advance(1000);
    await editInput(field === "title" ? "#plan-title" : "#plan-concierge-query", field === "title" ? "Our next night" : "Quiet in Clapham tonight");
    if (sessionFails) expect(document.body.textContent).toContain("could not be saved");
    else {
      expect(document.body.textContent).not.toContain("could not be saved");
      expect(readPlanDraftEnvelope(sessionStorage)?.savedAt).toBe("2026-11-03T12:00:01.000Z");
    }
    advance(2000);
    authSeedFixture.identityResolved = true;
    await act(async () => { root!.render(createElement(PlanComposer)); });
    await settle();
    expect(document.body.textContent).toContain("Shown on the invite as @Sam");
    const saved = readPlanDraftEnvelope(sessionStorage)!;
    if (sessionFails) {
      expect(document.body.textContent, "The real edit is still unsaved after automatic name adoption").toContain("could not be saved");
      expect(saved.draft[field === "title" ? "title" : "conciergeQuery"]).not.toBe(field === "title" ? "Our next night" : "Quiet in Clapham tonight");
    } else {
      expect(document.body.textContent).not.toContain("could not be saved");
      expect(saved.savedAt, "An automatic name is not a new edit and cannot refresh or backdate the saved request").toBe("2026-11-03T12:00:01.000Z");
    }
  },
);

it.each(["account"].flatMap((seed) => ["title", "description"].map((field) => ({ seed, field }))))(
  "clears a genuine save failure after a later persisted $field edit with $seed name adoption",
  async ({ seed, field }) => {
    const advance = pinClock();
    authSeedFixture.identityResolved = false;
    seedReadableBlankHostRequest();
    if (seed === "account") { authSeedFixture.user = { id: "private-test-account" }; authSeedFixture.handle = "Sam"; }

    blockStorageWrites("localStorage");
    const writableSession = blockStorageWrites("sessionStorage");
    await mountComposer();
    if (field === "description") await openTune();
    advance(1000);
    const selector = field === "title" ? "#plan-title" : "#plan-concierge-query";
    await editInput(selector, field === "title" ? "Our next night" : "Quiet in Clapham tonight");
    expect(document.body.textContent).toContain("could not be saved");
    advance(2000);
    authSeedFixture.identityResolved = true;
    await act(async () => { root!.render(createElement(PlanComposer)); });
    await settle();
    expect(document.body.textContent).toContain("Shown on the invite as @Sam");
    vi.stubGlobal("sessionStorage", writableSession);
    advance(3000);
    const finalValue = field === "title" ? "Our Friday night" : "Quiet in Clapham after work";
    await editInput(selector, finalValue);
    expect(readPlanDraftEnvelope(sessionStorage)?.draft[field === "title" ? "title" : "conciergeQuery"]).toBe(finalValue);
    expect(readPlanDraftEnvelope(sessionStorage)?.savedAt).toBe("2026-11-03T12:00:03.000Z");
    expect(document.body.textContent).not.toContain("could not be saved");
    await remountComposer();
    if (field === "description") await openTune();
    expect(document.querySelector<HTMLInputElement>(selector)?.value).toBe(finalValue);
    expect(document.body.textContent).not.toContain("could not be saved");
  },
);

it.each([false, true])("retains Session-only wizard progress without a route, reopened: %s", async (reopened) => {
  pinClock();
  seedCorrelatedLegacyWizardRequest();
  const intake = readPlanIntakeDraftWithMetadata()!.draft;
  const requestIntake = reopened ? reopenPlanIntakeStep(intake, "group-size") : intake;
  const draft = readPlanDraftEnvelope(sessionStorage)!.draft;
  expect(writePlanDraftEnvelope({ ...draft, stops: [{ key: 1, venueId: "", venueName: "" }], requestIntake }, "manual", sessionStorage, T0))
    .toMatchObject({ v1: true, v2: true });
  localStorage.clear();
  blockStorageWrites("localStorage");
  await mountComposer();
  for (let turn = 0; turn < 2; turn += 1) {
    await remountComposer();
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestIntake).toEqual(requestIntake);
    expect(readPlanDraftEnvelope(sessionStorage)?.savedAt).toBe("2026-11-03T12:00:00.000Z");
    expect(document.querySelector<HTMLInputElement>("#plan-describe-first-query")).toBeNull();
  }
});

it.each(["account"].flatMap((seed) => ["title", "description"].map((field) => ({ seed, field }))))(
  "keeps a saved $field edit readable after blocked automatic $seed name persistence",
  async ({ seed, field }) => {
    const advance = pinClock();
    authSeedFixture.identityResolved = false;
    seedReadableBlankHostRequest();
    if (seed === "account") { authSeedFixture.user = { id: "private-test-account" }; authSeedFixture.handle = "Sam"; }

    blockStorageWrites("localStorage");
    await mountComposer();
    if (field === "description") await openTune();
    advance(1000);
    await editInput(field === "title" ? "#plan-title" : "#plan-concierge-query", field === "title" ? "Our next night" : "Quiet in Clapham tonight");
    expect(readPlanDraftEnvelope(sessionStorage)?.savedAt).toBe("2026-11-03T12:00:01.000Z");
    blockStorageWrites("sessionStorage");
    advance(2000);
    authSeedFixture.identityResolved = true;
    await act(async () => { root!.render(createElement(PlanComposer)); });
    await settle();
    expect(document.body.textContent).toContain("Shown on the invite as @Sam");
    expect(document.body.textContent).not.toContain("could not be saved");
    expect(readPlanDraftEnvelope(sessionStorage)?.savedAt).toBe("2026-11-03T12:00:01.000Z");
    await remountComposer();
    if (field === "description") await openTune();
    expect(document.querySelector<HTMLInputElement>(field === "title" ? "#plan-title" : "#plan-concierge-query")?.value)
      .toBe(field === "title" ? "Our next night" : "Quiet in Clapham tonight");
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

it("does not interpret a saved remembered-area seed as a wizard choice", async () => {
  pinClock();
  const area = { kind: "patch", id: "soho" } as const;
  writeRememberedArea(area);
  const seeded = createPlanIntakeDraft(area);
  expect(writePlanIntakeDraft(seeded, localStorage, T0)).toBe(true);
  await mountComposer();
  expectRequestField("#plan-describe-first-query", "", "Plan it");
  expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft).toEqual(seeded);
});

it("remembers an explicit wizard opening over the same area seed", async () => {
  const advance = pinClock();
  const area = { kind: "patch", id: "soho" } as const;
  writeRememberedArea(area);
  expect(writePlanIntakeDraft(createPlanIntakeDraft(area), localStorage, T0)).toBe(true);
  await mountComposer();
  await editInput("#plan-describe-first-query", SOHO_REQUEST);
  advance(1000);
  await act(async () => action("Step by step").click());
  await settle();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.entryMode).toBe("wizard");
  advance(2000);
  await remountComposer();
  expect(document.querySelector(REQUEST_FIELDS)).toBeNull();
  expect(document.querySelector(".planIntake__count")?.textContent).toBe("Step 2 of 5");
  await act(async () => action("Describe instead").click());
  await settle();
  expectRequestField("#plan-concierge-query", SOHO_REQUEST, "Make a plan");
});

it.each(["account-handle", "remembered-host"] as const)("keeps an automatic %s out of a request and does not warn for a locally saved count", async (source) => {
  pinClock();
  seedAutomaticName(source);
  blockStorageWrites("sessionStorage");
  await mountComposer();
  await chooseFiveStops();
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.stopCount).toBe(5);
  expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
  expect(document.body.textContent).not.toContain("could not be saved");
});

it.each(["account-handle", "remembered-host"] as const)("does not own an automatic %s name in a typed request", async (source) => {
  pinClock();
  seedAutomaticName(source);
  await mountComposer();
  await editInput("#plan-describe-first-query", SOHO_REQUEST);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ creatorName: "", conciergeQuery: SOHO_REQUEST });
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).not.toContain("Sam");
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).not.toContain("Sam");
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

it.each([PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY])("preserves both route records after a clear with %s blocked", async (blockedKey) => {
  const advance = pinClock();
  seedTuneRoute("plan-generated");
  const routeV1 = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
  const routeV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
  const old = { ...CLEAR_REQUEST, conciergeQuery: "Old route", stops: [{ key: 1, venueId: "venue-a", venueName: "Pub A" }],
    routeReference: { savedAt: new Date(T0).toISOString(), operationKey: "handoff-operation" } };
  expect(writePlanDraftEnvelope(old, "manual", sessionStorage, T0)).toMatchObject({ v1: true, v2: true });
  rejectSessionRecordWrites([blockedKey]);
  advance(1000);
  expect(writePlanDraftEnvelope(CLEAR_REQUEST, "manual", sessionStorage, T0 + 1000)).toMatchObject({
    v1: blockedKey !== PLAN_DRAFT_KEY, v2: blockedKey !== PLAN_DRAFT_V2_KEY,
  });
  const sessionV1 = sessionStorage.getItem(PLAN_DRAFT_KEY);
  const sessionV2 = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
  advance(2000);
  await mountComposer();
  expectRequestField("#plan-describe-first-query", "", "Plan it");
  expect(document.body.textContent).not.toContain("Pub A");
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(sessionV1);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(sessionV2);
});

it("allows only a later Manchester acceptance when the hidden route copies really conflict", async () => {
  const advance = pinClock();
  seedTuneRoute("plan-generated");
  const legacy = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
  delete legacy.savedAt;
  const routeV1 = JSON.stringify(legacy);
  const accepted = { source: "near", cityId: "manchester", acceptedVenueId: "venue-mcr-1lwo5lo",
    acceptedArea: null, startsAt: null, displayEvidence: { kind: "directory", observedAt: null },
  } as const;
  expect(writePlanningIntent(accepted, { storage: sessionStorage, now: T0 })).not.toBeNull();
  advance(1000);
  expect(transferGeneratedRouteToDraft({ ...generatedProofFixture(3), operationKey: "conflicting-operation" },
    localStorage, "plan-generated", T0 + 1000)).toBe(true);
  localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, routeV1);
  const routeV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
  expect(reconcilePlanRouteDrafts(routeV2, routeV1, T0 + 1000)).toMatchObject({ conflicting: true, ambiguous: true });
  rejectSessionRecordWrites([PLAN_DRAFT_V2_KEY]);
  expect(writePlanDraftEnvelope(CLEAR_REQUEST, "manual", sessionStorage, T0 + 1000)).toMatchObject({ v1: true, v2: false });

  await mountComposer();
  expectRequestField("#plan-describe-first-query", "", "Plan it");
  expect(document.querySelector("[aria-label='Accepted plan context']")).toBeNull();

  advance(2000);
  expect(writePlanningIntent(accepted, { storage: sessionStorage, now: T0 + 2000 })).not.toBeNull();
  await remountComposer();
  expectRequestField("#plan-concierge-query", "", "Make a plan");
  expect(document.querySelector("[aria-label='Accepted plan context']")).not.toBeNull();
  expect(fetchMock.mock.calls.some(([input]) => String(input) === "/data/cities/manchester/venues_slim.json")).toBe(true);
  expect(document.body.textContent).not.toContain("Pub A");
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(routeV1);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(routeV2);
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
