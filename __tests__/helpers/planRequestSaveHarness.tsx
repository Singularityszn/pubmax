// Shared fixtures for the planRequestSaveFreshness*.test.tsx suites. Each suite
// declares the same vi.mock block, then calls registerPlanSaveSuite once.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, onTestFinished, vi } from "vitest";
import PlanComposer from "@/components/plan/PlanComposer";
import { openPlanSuggestions, settlePlanComposer as settle } from "./planComposerHarness";
import { startNewRequest } from "./planRequestQuestion";
import { createPlanIntakeDraft, nextLondonOccurrenceIso, PLAN_INTAKE_STORAGE_KEY, readPlanIntakeDraftWithMetadata, reopenPlanIntakeStep, skipRemainingPlanIntake, writePlanIntakeDraft } from "@/lib/planIntake";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { rememberPlanHostName } from "@/lib/planHostName";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, readPlanRouteDraftEnvelope } from "@/lib/planRouteDraft";
import { inferNightContext } from "@/lib/nightPlanning";
import { acceptMapVenue } from "@/lib/mapAcceptance";
import { transferGeneratedRouteToDraft } from "@/lib/mapRouteTransfer";
import { parsePlanGenerationIntake } from "@/lib/planGenerationIntake";
import { reconcilePlanContext } from "@/lib/planGenerationContext";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { readPlanningIntent } from "@/lib/planningIntent";
import { PLANNING_INTENT_STORAGE_KEY } from "@/lib/planStorageKeys";

export type AuthSeed = { user: { id: string; user_metadata?: Record<string, unknown> } | null; handle: string | null; identityResolved: boolean };
let authSeedFixture: AuthSeed;

export function clientProof(label: string): string {
  return `${btoa(JSON.stringify({ v: 1, expiresAt: Date.now() + 86_400_000 }))}.${label}`;
}

export let oldProof: string;

export let newProof: string;

export let competingProof: string;

export const GENERATED = {
  stops: [{ venueId: "venue-a", venueName: "Pub A" }],
  inferredContext: { ...inferNightContext("Clapham tonight").context, stopCount: 1 },
  get groundingProof() { return newProof; },
  operationKey: "default-generation", routeRevision: 1,
};

export const T0 = Date.parse("2026-11-03T12:00:00.000Z");

export const CLIENT_PROOF_LIFETIME = 3_600_000;

export const START = "2026-11-03T19:00";

export let root: Root | null = null;

let host: HTMLElement | null = null;

export let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

export async function mountComposer(): Promise<void> {
  host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = createRoot(host!);
    root.render(createElement(PlanComposer));
  });
  await settle();
  await openPlanSuggestions(host);
  if (document.querySelector(".planStops__placeholder")) {
    await act(async () => {
      await vi.waitFor(() => expect(document.querySelector(".planStops__placeholder")).toBeNull(), { timeout: 4000 });
    });
  }
}

export async function remountComposer(): Promise<void> {
  const current = root!;
  await act(async () => { current.unmount(); });
  root = null;
  host?.remove();
  host = null;
  await mountComposer();
}

export function blockStorageWrites(name: "localStorage" | "sessionStorage"): Storage {
  const storage = window[name];
  vi.stubGlobal(name, {
    getItem: storage.getItem.bind(storage),
    setItem: () => { throw new DOMException("Storage is full", "QuotaExceededError"); },
    removeItem: storage.removeItem.bind(storage), clear: storage.clear.bind(storage),
    key: storage.key.bind(storage), get length() { return storage.length; },
  } satisfies Storage);
  return storage;
}

export function rejectRouteWrites(keys: string[]): Storage {
  const storage = localStorage;
  vi.stubGlobal("localStorage", {
    getItem: storage.getItem.bind(storage),
    setItem: (key: string, value: string) => {
      if (keys.includes(key)) throw new DOMException("Storage is full", "QuotaExceededError");
      storage.setItem(key, value);
    },
    removeItem: storage.removeItem.bind(storage), clear: storage.clear.bind(storage),
    key: storage.key.bind(storage), get length() { return storage.length; },
  } satisfies Storage);
  return storage;
}

export async function openTune(): Promise<void> {
  const tune = [...document.querySelectorAll("button")].find((button) => button.textContent?.includes("Tune details"))!;
  // A real click focuses the button, so it is the focus the sheet returns to.
  await act(async () => { tune.focus(); tune.click(); });
  await vi.waitFor(() => {
    if (!document.querySelector("[role='dialog'] #plan-concierge-query")) throw new Error("Tune details has not mounted");
    // The sheet takes focus a frame after it opens. A press before that frame
    // would have its focus taken back, which no reader's tap can hit.
    if (document.activeElement?.getAttribute("role") !== "dialog") throw new Error("Tune details has not taken focus");
  }, { timeout: 4000 });
}

export async function sortAgainFromTune(): Promise<void> {
  const again = [...document.querySelectorAll<HTMLButtonElement>("[role='dialog'] button")].find((button) => button.textContent === "Plan it again")!;
  await act(async () => { again.click(); });
  await settle();
  await settle();
}

export function seedStaleRoute(wizard = false): void {
  const intake = skipRemainingPlanIntake(createPlanIntakeDraft());
  const timed = {
    ...intake, skippedSteps: intake.skippedSteps.filter((step) => step !== "time-window"),
    answers: { ...intake.answers, timeWindow: "evening" as const, exactStartIso: "2026-11-03T19:00:00.000Z" },
  };
  expect(writePlanIntakeDraft(wizard ? reopenPlanIntakeStep(timed, "accessibility") : timed, localStorage, T0)).toBe(true);
  writePlanDraftEnvelope({
    title: "Night", creatorName: "Captain", startTime: START, conciergeQuery: "",
    stops: [{ key: 1, venueId: "venue-a", venueName: "Pub A" }],
  }, "manual", sessionStorage, T0);
  localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify({
    savedAt: new Date(T0).toISOString(), stops: GENERATED.stops.map((stop, index) => ({ key: index + 1, ...stop, alternatives: [] })),
    nightContext: GENERATED.inferredContext, routeNight: null, routeRevision: 1,
    routeStale: true, groundingProof: oldProof, createOperationKey: "old-operation", planAnchor: null,
  }));
}

export async function editInput(selector: string, value: string): Promise<void> {
  await act(async () => {
    const field = document.querySelector<HTMLInputElement>(selector)!;
    expect(field).not.toBeNull();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

export function pinClock(): (offset: number) => void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  onTestFinished(() => { vi.useRealTimers(); });
  return (offset) => vi.setSystemTime(T0 + offset);
}

export async function regenerate(): Promise<Record<string, unknown>> {
  await openTune();
  await editInput("#plan-concierge-query", "Clapham tonight");
  await sortAgainFromTune();
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  expect(post).toBeDefined();
  return JSON.parse(String(post[1]?.body));
}

export async function saveRoute(): Promise<Record<string, unknown>> {
  await act(async () => document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit());
  // The save runs through several awaits before it posts. A loaded runner can
  // need more than one flush, so wait for the request rather than assume it.
  let post: (typeof fetchMock.mock.calls)[number] | undefined;
  await vi.waitFor(async () => {
    await act(async () => { await Promise.resolve(); });
    post = fetchMock.mock.calls.find(([input]) => String(input) === "/api/plans");
    expect(post, document.querySelector("#plan-composer-error")?.textContent ?? "No plan save request").toBeDefined();
  });
  return JSON.parse(String(post![1]?.body));
}

export function seedCurrentRouteBeforeFailedGeneration(): void {
  seedStaleRoute();
  const route = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
  const generated = generatedProofFixture();
  const reference = { savedAt: route.savedAt, operationKey: generated.operationKey };
  localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify({
    ...route, routeStale: false, groundingProof: generated.groundingProof, createOperationKey: generated.operationKey,
  }));
  const plan = readPlanDraftEnvelope(sessionStorage)!;
  expect(writePlanDraftEnvelope({ ...plan.draft, routeReference: reference }, plan.origin, sessionStorage, T0).v2).toBe(true);
}

export function seedTuneRoute(origin: "map-generated" | "plan-generated", withIntake = false): void {
  const payload = btoa(JSON.stringify({ v: 1, expiresAt: T0 + 3_600_000 }));
  expect(transferGeneratedRouteToDraft({
    ...GENERATED,
    inferredContext: {
      ...GENERATED.inferredContext, nightArea: "clapham", daypart: "evening", partyType: "friends",
      groupSize: 4, budget: "standard", budgetLimitPence: 4500, drinkCategory: "wine", zeroProof: false,
      transportConstraints: [],
    },
    groundingProof: `${payload}.test-only-signature`, operationKey: "handoff-operation",
    outcome: "unanchored", anchorVenueId: null, anchorSource: null,
  }, localStorage, origin, T0)).toBe(true);
  if (withIntake) {
    const draft = skipRemainingPlanIntake(createPlanIntakeDraft());
    const completed = { ...draft, currentStep: "accessibility", skippedSteps: ["accessibility"], answers: {
      ...draft.answers, area: "clapham", timeWindow: "evening", groupSize: 4,
      exactStartIso: nextLondonOccurrenceIso("evening", new Date(T0)),
      budget: "standard", budgetLimitPence: 4500,
    } } satisfies ReturnType<typeof createPlanIntakeDraft>;
    expect(writePlanIntakeDraft(completed, localStorage, T0)).toBe(true);
    expect(readPlanIntakeDraftWithMetadata(localStorage, T0)?.draft).toEqual(completed);
  }
}

export async function editTuneControl(id: string, value: string): Promise<void> {
  const selector = `#plan-context-${id}`;
  if (document.querySelector(selector) instanceof HTMLInputElement) {
    await editInput(selector, value);
    return;
  }
  await act(async () => {
    const field = document.querySelector<HTMLSelectElement>(selector)!;
    expect(field).not.toBeNull();
    field.value = value;
    field.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle();
}

export function reconciledGenerationContext() {
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  const request = JSON.parse(String(post[1]?.body));
  const parsed = parsePlanGenerationIntake(request.intake, new Date(T0));
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.message);
  return reconcilePlanContext(request.query ?? "", request.context, parsed.value, new Date(T0)).context;
}

export async function generateFromDescription(query = "Clapham tonight"): Promise<void> {
  await mountComposer();
  await editInput("#plan-describe-first-query", query);
  await act(async () => {
    [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent === "Plan it")!.click();
  });
  await settle();
}

export async function confirmFreshAsk(channel: "url" | "session", query: string): Promise<void> {
  if (channel === "url") {
    window.history.replaceState({}, "", `/plan?query=${encodeURIComponent(query)}`);
  } else {
    sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query }));
  }
  await remountComposer();
  if (channel === "url") await startNewRequest();
}

export function seedTimedRoute(timeWindow: "after-work" | "evening" | "late", input: string): void {
  seedStaleRoute();
  const route = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
  localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify({
    ...route, nightContext: { ...route.nightContext, daypart: timeWindow === "late" ? "late_night" : timeWindow === "after-work" ? "after_work" : "evening" },
  }));
  const intake = readPlanIntakeDraftWithMetadata(localStorage, T0)!.draft;
  const timed = { ...intake, answers: { ...intake.answers, timeWindow, exactStartIso: `${input}:00.000Z` } };
  expect(writePlanIntakeDraft(timed, localStorage, T0)).toBe(true);
  expect(readPlanIntakeDraftWithMetadata(localStorage, T0)?.draft).toEqual(timed);
  const session = readPlanDraftEnvelope(sessionStorage)!;
  writePlanDraftEnvelope({ ...session.draft, startTime: input }, session.origin, sessionStorage, T0);
}

export function generateWithServerContext(): void {
  fetchMock.mockImplementation(async (input, init) => {
    let body: unknown = [];
    if (String(input).includes("/api/plans/generate")) {
      const request = JSON.parse(String(init?.body));
      const parsed = parsePlanGenerationIntake(request.intake, new Date());
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) throw new Error(parsed.message);
      body = { ...GENERATED, inferredContext: reconcilePlanContext(request.query ?? "", request.context, parsed.value, new Date()).context };
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  });
}

export const TIME_EDITS = [
  { from: "evening", input: START, daypart: "late_night", window: "late", output: "2026-11-03T22:00" },
  { from: "late", input: "2026-11-03T23:30", daypart: "evening", window: "evening", output: START },
  { from: "after-work", input: "2026-11-03T17:45", daypart: "evening", window: "evening", output: START },
  { from: "evening", input: "2026-11-03T22:30", daypart: "late_night", window: "late", output: "2026-11-03T22:30" },
  { from: "late", input: "2026-11-03T22:30", daypart: "evening", window: "evening", output: "2026-11-03T22:30" },
  { from: "late", input: "2026-11-04T01:30", daypart: "evening", window: "evening", output: "2026-11-04T19:00" },
  { from: "evening", input: START, daypart: "daytime", window: null, output: START },
  { from: "evening", input: START, daypart: "get_home", window: null, output: START },
] as const;

export function generatedProofFixture(stopCount: 1 | 3 = 1) {
  const payload = btoa(JSON.stringify({ v: 1, expiresAt: T0 + CLIENT_PROOF_LIFETIME }));
  return {
    ...GENERATED,
    stops: stopCount === 1 ? GENERATED.stops : [
      { venueId: "venue-a", venueName: "Pub A" },
      { venueId: "venue-b", venueName: "Pub B" },
      { venueId: "venue-c", venueName: "Pub C" },
    ],
    inferredContext: { ...GENERATED.inferredContext, stopCount },
    groundingProof: `${payload}.test-only-signature`, operationKey: "proof-operation",
    outcome: "unanchored", anchorVenueId: null, anchorSource: null,
  };
}

export async function generateProofRoute(stopCount: 1 | 3 = 1): Promise<ReturnType<typeof generatedProofFixture>> {
  const generated = generatedProofFixture(stopCount);
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
    String(input).includes("/api/plans/generate") ? generated : [],
  ), { status: 200, headers: { "content-type": "application/json" } }));
  await generateFromDescription();
  return generated;
}

export function expectNoRouteSave(): void {
  expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans")).toHaveLength(0);
}

export async function attemptRouteSave(): Promise<void> {
  await act(async () => { document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit(); });
  expectNoRouteSave();
}

export function lockButton(): HTMLButtonElement {
  return [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((button) => button.textContent === "Lock it in")!;
}

export async function chooseFiveStops(): Promise<void> {
  const picker = [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((button) => button.textContent?.trim() === "5")!;
  await act(async () => { picker.click(); });
  await settle();
  expect(picker.getAttribute("aria-pressed")).toBe("true");
}

export function seedCompletedFiveStopIntake(): void {
  const draft = skipRemainingPlanIntake(createPlanIntakeDraft());
  expect(writePlanIntakeDraft({
    ...draft, answers: { ...draft.answers, stopCount: 5, stopCountSource: "picker" },
  }, localStorage, T0)).toBe(true);
}

export function seedSplitSaveRequest(query: string, count: 1 | 3): void {
  const complete = skipRemainingPlanIntake(createPlanIntakeDraft());
  const intake = { ...complete, answers: { ...complete.answers, stopCount: count } };
  expect(writePlanIntakeDraft(intake, localStorage, T0, null, {})).toBe(true);
  expect(writePlanDraftEnvelope({
    title: "Night", creatorName: "Captain", startTime: START, conciergeQuery: query,
    stops: [], requestedStopCount: count, requestIntake: intake, routeReference: null, explicitNightContext: {},
  }, "manual", sessionStorage, T0)).toMatchObject({ v1: true, v2: true });
}

export type SaveMatrixField = "count" | "description" | "time-preset" | "time-no-preset" | "title";

export type SaveMatrixMode = "intake-only-empty" | "session-only-valid" | "neither-empty" | "neither-valid" | "both-valid";

export const saveMatrixFields: SaveMatrixField[] = ["count", "description", "time-preset", "time-no-preset", "title"];

export const saveMatrixModes: SaveMatrixMode[] = ["intake-only-empty", "session-only-valid", "neither-empty", "neither-valid", "both-valid"];

export function saveMatrixExpectedValue(field: SaveMatrixField): string {
  if (field === "count") return "5";
  if (field === "description") return "Quiet in Clapham tonight";
  if (field === "time-preset") return "2026-11-03T20:00";
  if (field === "time-no-preset") return "2026-11-04T21:30";
  return "Our Friday";
}

export function saveMatrixSelector(field: SaveMatrixField): string {
  if (field === "count") return "#plan-context-stops";
  if (field === "description") return "#plan-concierge-query";
  if (field === "time-preset" || field === "time-no-preset") return "#plan-time";
  return "#plan-title";
}

export function saveMatrixPublicReads(field: SaveMatrixField) {
  const intake = readPlanIntakeDraftWithMetadata(localStorage);
  const session = readPlanDraftEnvelope(sessionStorage);
  const expected = saveMatrixExpectedValue(field);
  let intakeValue: unknown;
  let sessionValue: unknown;
  if (field === "count") {
    intakeValue = intake?.draft.answers.stopCount === undefined ? undefined : String(intake.draft.answers.stopCount);
    sessionValue = session?.draft.requestedStopCount === undefined ? undefined : String(session.draft.requestedStopCount);
  } else if (field === "description") sessionValue = session?.draft.conciergeQuery;
  else if (field === "title") sessionValue = session?.draft.title;
  else {
    intakeValue = intake?.draft.answers.exactStartIso?.slice(0,16);
    sessionValue = session?.draft.startTime;
  }
  return { intakeValue, sessionValue, intakeCarriesEdit: intakeValue === expected, sessionCarriesEdit: sessionValue === expected };
}

export type AutomaticNameSource = "account-handle" | "account-full-name" | "account-name" | "remembered-host";

export const automaticNameSources: AutomaticNameSource[] = ["account-handle"];

export function seedAutomaticName(source: AutomaticNameSource): void {
  if (source === "remembered-host") {
    rememberPlanHostName(localStorage, "Sam");
    return;
  }
  authSeedFixture.user = { id: "private-test-account", user_metadata: source === "account-full-name"
    ? { full_name: "Sam" } : source === "account-name" ? { name: "Sam" } : {} };
  authSeedFixture.handle = source === "account-handle" ? "Sam" : null;
}

export function rejectSessionRecordWrites(keys: string[]): void {
  const storage = sessionStorage;
  vi.stubGlobal("sessionStorage", {
    getItem: storage.getItem.bind(storage),
    setItem: (key: string, value: string) => {
      if (keys.includes(key)) throw new DOMException("Storage is full", "QuotaExceededError");
      storage.setItem(key, value);
    },
    removeItem: storage.removeItem.bind(storage), clear: storage.clear.bind(storage),
    key: storage.key.bind(storage), get length() { return storage.length; },
  } satisfies Storage);
}

export const cosmeticContextChoices = [
  { id: "area", value: "piccadilly-soho", context: { nightArea: "piccadilly-soho" } },
  { id: "time", value: "late_night", context: { daypart: "late_night" } },
  { id: "time", value: "daytime", context: { daypart: "daytime" } },
  { id: "time", value: "get_home", context: { daypart: "get_home" } },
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
] as const;

export function seedCorrelatedLegacyWizardRequest(): string {
  const base = skipRemainingPlanIntake(createPlanIntakeDraft());
  const intake = { ...base, skippedSteps: [], answers: {
    ...base.answers, area: "clapham" as const, timeWindow: "evening" as const,
    exactStartIso: "2026-11-03T19:00:00.000Z", groupSize: 6,
    stopCount: 3 as const, stopCountSource: "picker" as const,
    budget: "value" as const, budgetLimitPence: 3500, accessibilityNeeds: ["step-free" as const],
  } };
  expect(writePlanIntakeDraft(intake, localStorage, T0, null)).toBe(true);
  const stops = [
    { key: 1, venueId: "venue-a", venueName: "Pub A" },
    { key: 2, venueId: "venue-b", venueName: "Pub B" },
    { key: 3, venueId: "venue-c", venueName: "Pub C" },
  ];
  writePlanDraftEnvelope({ title: "Legacy night", creatorName: "Captain", startTime: START, conciergeQuery: "", stops,
    requestedStopCount: 3, requestedStopCountSource: "picker", routeReference: null,
  }, "manual", sessionStorage, T0);
  const context = { ...inferNightContext("Clapham tonight").context, stopCount: 3, groupSize: 6,
    budget: "value", budgetLimitPence: 3500, accessibility: ["step-free"], zeroProof: true, drinkCategory: null };
  localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify({
    savedAt: new Date(T0).toISOString(), stops: stops.map((stop) => ({ ...stop, alternatives: [] })),
    nightContext: context, explicitNightContext: { zeroProof: true, drinkCategory: null },
    routeNight: { nightArea: "clapham", daypart: "evening" }, routeRevision: 1,
    routeStale: true, groundingProof: null, createOperationKey: null, planAnchor: null,
  }));
  const intakeRecord = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
  return intakeRecord!;
}

export async function expectLegacyWizardGenerationInputs(): Promise<void> {
  await sortAgainFromTune();
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  const request = JSON.parse(String(post[1]?.body));
  const reconciled = reconciledGenerationContext();
  expect.soft(request.intake).toMatchObject({ groupSize: 6, accessibilityNeeds: ["step-free"],
    area: { kind: "night-patch", id: "clapham" },
    timeWindow: { id: "evening", exactStartIso: "2026-11-03T19:00:00.000Z" },
    budget: { tier: "value", limitPence: 3500 },
  });
  expect(reconciled).toMatchObject({ groupSize: 6, accessibility: ["step-free"], budget: "value", budgetLimitPence: 3500, zeroProof: true });
}

export function seedReadableBlankHostRequest(): void {
  seedCorrelatedLegacyWizardRequest();
  const intake = readPlanIntakeDraftWithMetadata(localStorage)!.draft;
  const context = { ...inferNightContext("Clapham tonight").context, stopCount: 3, groupSize: 6,
    budget: "value" as const, budgetLimitPence: 3500, accessibility: ["step-free"], zeroProof: false, drinkCategory: null };
  const generated = { ...generatedProofFixture(3), inferredContext: context };
  expect(transferGeneratedRouteToDraft(generated, localStorage, "plan-generated", T0)).toBe(true);
  const reference = { savedAt: new Date(T0).toISOString(), operationKey: generated.operationKey };
  const draft = readPlanDraftEnvelope(sessionStorage)!.draft;
  expect(writePlanDraftEnvelope({ ...draft, creatorName: "", requestIntake: intake, explicitNightContext: {}, routeReference: reference },
    "manual", sessionStorage, T0)).toMatchObject({ v1: true, v2: true });
  expect(writePlanIntakeDraft(intake, localStorage, T0, reference, {})).toBe(true);
}

export const SOHO_REQUEST = "Quiet in Soho for 4 today at 19:00";

export const REQUEST_FIELDS = "#plan-describe-first-query, #plan-concierge-query";

export function action(label: string): HTMLButtonElement {
  const button = [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((candidate) => candidate.textContent?.trim() === label);
  expect(button, label).toBeDefined();
  return button!;
}

export function expectRequestField(selector: string, value: string, generationLabel: string): void {
  expect(document.querySelectorAll(REQUEST_FIELDS)).toHaveLength(1);
  expect(document.querySelector<HTMLInputElement>(selector)?.value).toBe(value);
  expect([...document.querySelectorAll("button")].filter((button) =>
    ["Plan it", "Make a plan", "Plan it again", "Regenerate route"].includes(button.textContent?.trim() ?? ""),
  ).map((button) => button.textContent?.trim())).toEqual([generationLabel]);
  expect(document.querySelector("[data-result]")).toBeNull();
  expect(document.querySelector(".planComposer__routeStale")).toBeNull();
}

export const CLEAR_REQUEST = { title: "Night", creatorName: "", startTime: START, conciergeQuery: "", stops: [], routeReference: null };

export async function saveCorrelatedRouteBeforeProofExpiry() {
  const advance = pinClock();
  rememberPlanHostName(localStorage, "Captain");
  await mountComposer();
  advance(1000);
  const query = "Three pubs in Clapham tonight";
  await editInput("#plan-describe-first-query", query);
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: new Date(T0 + 1000).toISOString(), draft: { conciergeQuery: query, stops: [] },
  });
  const sessionV1 = sessionStorage.getItem(PLAN_DRAFT_KEY);
  const sessionV2 = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
  const session = blockStorageWrites("sessionStorage");

  const generationTime = T0 + 2000;
  const proofExpiresAt = generationTime + 2 * 60 * 60 * 1000;
  const proofPayload = btoa(JSON.stringify({ v: 1, expiresAt: proofExpiresAt }));
  const generated = { ...generatedProofFixture(3), groundingProof: `${proofPayload}.test-only-signature` };
  fetchMock.mockImplementation(async (input) => Response.json(
    String(input).includes("/api/plans/generate") ? generated : [],
  ));
  advance(2000);
  await act(async () => action("Plan it").click());
  await settle();
  expect(document.querySelector("[data-result='true']")).not.toBeNull();
  const savedAt = new Date(generationTime).toISOString();
  expect(readPlanRouteDraftEnvelope(localStorage, proofExpiresAt)).toMatchObject({
    savedAt, value: { operationKey: generated.operationKey, groundingProof: generated.groundingProof, routeStale: false },
  });
  expect(readPlanIntakeDraftWithMetadata(localStorage, proofExpiresAt)).toMatchObject({
    savedAt, routeReference: { savedAt, operationKey: generated.operationKey },
  });
  return {
    advance, proofExpiresAt, savedAt, operationKey: generated.operationKey, session, sessionV1, sessionV2,
    routeV1: localStorage.getItem(PLAN_ROUTE_DRAFT_KEY), routeV2: localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY),
    intake: localStorage.getItem(PLAN_INTAKE_STORAGE_KEY),
  };
}

export async function expectExpiredCorrelatedPreview() {
  await vi.waitFor(() => expect(document.querySelector("#plan-route-stale-title")?.textContent).toBe("This route needs a refresh"));
  expect(document.querySelector("[data-result='true']")).not.toBeNull();
  expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(["Pub A", "Pub B", "Pub C"]);
  expect([...document.querySelectorAll<HTMLAnchorElement>(".planStop__open")]
    .map((node) => new URL(node.href).searchParams.get("sel"))).toEqual(["venue-a", "venue-b", "venue-c"]);
  expect(document.querySelector("#plan-route-stale-title")?.textContent).toBe("This route needs a refresh");
  expect(document.body.textContent).toContain("Opening and travel checks are unavailable for this restored draft.");
  expect(lockButton().getAttribute("aria-disabled")).toBe("true");
}

export function expectOriginalExpiredRouteRecords(fixture: Awaited<ReturnType<typeof saveCorrelatedRouteBeforeProofExpiry>>) {
  expect(readPlanRouteDraftEnvelope(localStorage)).toMatchObject({
    savedAt: fixture.savedAt, value: { operationKey: fixture.operationKey, groundingProof: null, routeStale: true },
  });
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.routeReference)
    .toEqual({ savedAt: fixture.savedAt, operationKey: fixture.operationKey });
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(fixture.routeV1);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(fixture.routeV2);
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(fixture.intake);
}

export async function seedLaterMapAcceptance(format: "v1" | "v2") {
  const advance = pinClock();
  const session = blockStorageWrites("sessionStorage");
  const legacy = format === "v1";
  if (legacy) rejectRouteWrites([PLAN_ROUTE_DRAFT_V2_KEY]);
  const generated = generatedProofFixture(3);
  fetchMock.mockImplementation(async (input) => Response.json(
    String(input).includes("/api/plans/generate") ? generated : [],
  ));
  await generateFromDescription("Three pubs in Clapham tonight");
  expect(transferGeneratedRouteToDraft({
    ...generated, outcome: "route", anchorVenueId: "venue-a", anchorSource: "near",
  }, localStorage, "map-generated", T0)).toBe(!legacy);
  const routeV1 = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
  const routeV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
  const intake = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);

  advance(CLIENT_PROOF_LIFETIME + 1000);
  vi.stubGlobal("sessionStorage", session);
  const result = acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-new" }, { storage: session });
  expect(result).toMatchObject({ accepted: true, destination: "/plan", telemetry: { source: "map-search" } });
  expect(readPlanningIntent({ storage: session })).toMatchObject({
    acceptedVenueId: "venue-new", acceptedAt: new Date(Date.now()).toISOString(), source: "map-search",
  });
  fetchMock.mockImplementation(async (input) => Response.json(
    String(input).includes("venues_slim") ? [{ id: "venue-new", name: "New Pub" }] : [],
  ));
  window.history.replaceState({}, "", result.destination!);
  return { advance, routeV1, routeV2, intake };
}

export function acceptanceRecords() {
  return [
    sessionStorage.getItem(PLANNING_INTENT_STORAGE_KEY),
    sessionStorage.getItem(PLAN_DRAFT_KEY), sessionStorage.getItem(PLAN_DRAFT_V2_KEY),
    localStorage.getItem(PLAN_ROUTE_DRAFT_KEY), localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY),
    localStorage.getItem(PLAN_INTAKE_STORAGE_KEY),
  ];
}

export async function generateAcceptedRouteForLock() {
  const clock = await seedLaterMapAcceptance("v2");
  const advance = (offset: number) => clock.advance(CLIENT_PROOF_LIFETIME + 1000 + offset);
  const generated = {
    ...generatedProofFixture(3), anchored: true, grounded: true,
    groundingProof: clientProof("accepted-lock-route"),
    outcome: "route", anchorVenueId: "venue-new", anchorSource: "map-search",
    stops: [{ venueId: "venue-new", venueName: "New Pub" }, ...generatedProofFixture(3).stops.slice(1)],
  };
  fetchMock.mockImplementation(async (input) => Response.json(
    String(input).includes("/api/plans/generate") ? generated : [{ id: "venue-new", name: "New Pub" }],
  ));
  sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query: "Three pubs in Clapham tonight" }));
  await remountComposer();
  advance(1000);
  await act(async () => action("Make a plan").click());
  await settle();
  await editInput("#plan-title", "Our accepted night");
  expect(lockButton().getAttribute("aria-disabled")).toBeNull();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.provisionalStop).toBeUndefined();
  expect(acceptanceRecords().every((record) => record !== null)).toBe(true);
  fetchMock.mockClear();
  return { advance, generated };
}

export function createdAcceptedPlan(generated: Pick<ReturnType<typeof generatedProofFixture>, "stops">) {
  return {
    created: true, grounded: true, memberToken: "test-host-capability",
    plan: { plan: { id: "accepted-lock-plan", status: "draft" }, stops: generated.stops },
  };
}

export function registerPlanSaveSuite(seed: AuthSeed): void {
  authSeedFixture = seed;
  beforeEach(() => {
    oldProof = clientProof("old");
    newProof = clientProof("new");
    competingProof = clientProof("competing");
    authSeedFixture.user = { id: "private-test-account" };
    authSeedFixture.handle = "Captain";
    authSeedFixture.identityResolved = true;
    fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      return new Response(JSON.stringify(url.includes("/api/plans/generate") ? GENERATED : []), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    sessionStorage.clear();
    localStorage.clear();
    window.history.replaceState({}, "", "/plan");
  });

  afterEach(async () => {
    if (root) {
      const current = root;
      await act(async () => { current.unmount(); });
    }
    root = null;
    host?.remove();
    host = null;
    vi.unstubAllGlobals();
    sessionStorage.clear();
    localStorage.clear();
  });
}
