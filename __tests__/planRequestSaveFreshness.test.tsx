// @vitest-environment jsdom

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/components/plan/usePlanActionAccount", () => ({ usePlanActionAccount: () => () => true }));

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
vi.mock("@/lib/authClient", async (original) => ({
  ...await original<typeof import("@/lib/authClient")>(),
  getAccessToken: async () => authSeedFixture.user ? "fixture-token" : null,
}));
vi.mock("@/lib/abortableDelay", async (original) => ({
  ...await original<typeof import("@/lib/abortableDelay")>(),
  waitUnlessAborted: async (_delay: number, signal: AbortSignal) => !signal.aborted,
}));
vi.mock("@/lib/authedFetch", async (original) => {
  const actual = await original<typeof import("@/lib/authedFetch")>();
  return {
    ...actual,
    authedActionFetch: (...args: Parameters<typeof actual.authedActionFetch>) => {
      actual.publishAuthActionState({ status: authSeedFixture.user ? "signed-in" : "signed-out", identityResolved: authSeedFixture.identityResolved });
      return actual.authedActionFetch(...args);
    },
  };
});
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ ...authSeedFixture, session: null, loading: false }),
}));

vi.mock("@/components/plan/PlanCultureOpener", () => ({ default: () => null }));
vi.mock("@/components/wanted/WantedPlanChips", () => ({ default: () => null }));
vi.mock("@/components/plan/PlanRouteMiniMap", () => ({ default: () => null }));
vi.mock("@/lib/analytics", () => ({ trackEvent: () => undefined, trackMeaningfulCoreAction: () => undefined, laneSourceFromSearch: () => null }));
import PlanComposer from "@/components/plan/PlanComposer";
import { openPlanSuggestions, settlePlanComposer as settle } from "./helpers/planComposerHarness";
import { createPlanIntakeDraft, defaultLondonStartInput, nextLondonOccurrenceIso, PLAN_INTAKE_STORAGE_KEY, readPlanIntakeDraftWithMetadata, reopenPlanIntakeStep, skipRemainingPlanIntake, writePlanIntakeDraft } from "@/lib/planIntake";
import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { rememberPlanHostName } from "@/lib/planHostName";
import { rememberLastCrew } from "@/lib/lastCrew";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, readPlanRouteDraftEnvelope, reconcilePlanRouteDrafts } from "@/lib/planRouteDraft";
import { inferNightContext } from "@/lib/nightPlanning";
import { acceptMapVenue } from "@/lib/mapAcceptance";
import { transferGeneratedRouteToDraft } from "@/lib/mapRouteTransfer";
import { parsePlanGenerationIntake } from "@/lib/planGenerationIntake";
import { reconcilePlanContext } from "@/lib/planGenerationContext";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { PLANNING_INTENT_STORAGE_KEY, readPlanningIntent, writePlanningIntent } from "@/lib/planningIntent";
import { writeRememberedArea } from "@/lib/nightPatches";
import { clearPersistedPlanDrafts } from "@/lib/planComposerHandoff";

function clientProof(label: string): string {
  return `${btoa(JSON.stringify({ v: 1, expiresAt: Date.now() + 86_400_000 }))}.${label}`;
}

let oldProof: string;
let newProof: string;
let competingProof: string;

const GENERATED = {
  stops: [{ venueId: "venue-a", venueName: "Pub A" }],
  inferredContext: { ...inferNightContext("Clapham tonight").context, stopCount: 1 },
  get groundingProof() { return newProof; },
  operationKey: "default-generation", routeRevision: 1,
};
const T0 = Date.parse("2026-11-03T12:00:00.000Z");
const CLIENT_PROOF_LIFETIME = 3_600_000;
const START = "2026-11-03T19:00";
let root: Root | null = null;
let host: HTMLElement | null = null;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

beforeEach(() => {
  oldProof = clientProof("old");
  newProof = clientProof("new");
  competingProof = clientProof("competing");
  authSeedFixture.user = null;
  authSeedFixture.handle = null;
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

async function mountComposer(): Promise<void> {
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

async function remountComposer(): Promise<void> {
  const current = root!;
  await act(async () => { current.unmount(); });
  root = null;
  host?.remove();
  host = null;
  await mountComposer();
}

function blockStorageWrites(name: "localStorage" | "sessionStorage"): Storage {
  const storage = window[name];
  vi.stubGlobal(name, {
    getItem: storage.getItem.bind(storage),
    setItem: () => { throw new DOMException("Storage is full", "QuotaExceededError"); },
    removeItem: storage.removeItem.bind(storage), clear: storage.clear.bind(storage),
    key: storage.key.bind(storage), get length() { return storage.length; },
  } satisfies Storage);
  return storage;
}

function rejectRouteWrites(keys: string[]): Storage {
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

async function openTune(): Promise<void> {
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

async function sortAgainFromTune(): Promise<void> {
  const again = [...document.querySelectorAll<HTMLButtonElement>("[role='dialog'] button")].find((button) => button.textContent === "Plan it again")!;
  await act(async () => { again.click(); });
  await settle();
  await settle();
}

function seedStaleRoute(wizard = false): void {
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

async function editInput(selector: string, value: string): Promise<void> {
  await act(async () => {
    const field = document.querySelector<HTMLInputElement>(selector)!;
    expect(field).not.toBeNull();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

function pinClock(): (offset: number) => void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  onTestFinished(() => { vi.useRealTimers(); });
  return (offset) => vi.setSystemTime(T0 + offset);
}

async function regenerate(): Promise<Record<string, unknown>> {
  await openTune();
  await editInput("#plan-concierge-query", "Clapham tonight");
  await sortAgainFromTune();
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  expect(post).toBeDefined();
  return JSON.parse(String(post[1]?.body));
}

async function saveRoute(): Promise<Record<string, unknown>> {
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

function seedCurrentRouteBeforeFailedGeneration(): void {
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
      expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Captain");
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
    { field: "creator", selector: "#plan-name", value: "Alex", stored: "creatorName" },
  ].flatMap((testCase) => [false, true].map((routeBlocked) => ({ ...testCase, routeBlocked }))))("dates a $field edit without redating the route, blocked: $routeBlocked", async ({ selector, value, stored, routeBlocked }) => {
    const advance = pinClock();
    seedStaleRoute();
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

function seedTuneRoute(origin: "map-generated" | "plan-generated", withIntake = false): void {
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

async function editTuneControl(id: string, value: string): Promise<void> {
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
    await editInput("#plan-name", "Captain");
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

function reconciledGenerationContext() {
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  const request = JSON.parse(String(post[1]?.body));
  const parsed = parsePlanGenerationIntake(request.intake, new Date(T0));
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.message);
  return reconcilePlanContext(request.query ?? "", request.context, parsed.value, new Date(T0)).context;
}

async function generateFromDescription(query = "Clapham tonight"): Promise<void> {
  await mountComposer();
  await editInput("#plan-describe-first-query", query);
  await act(async () => {
    [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent === "Plan it")!.click();
  });
  await settle();
}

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

async function confirmFreshAsk(channel: "url" | "session", query: string): Promise<void> {
  if (channel === "url") {
    window.history.replaceState({}, "", `/plan?query=${encodeURIComponent(query)}`);
  } else {
    sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query }));
  }
  await remountComposer();
}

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

function seedTimedRoute(timeWindow: "after-work" | "evening" | "late", input: string): void {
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

function generateWithServerContext(): void {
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

const TIME_EDITS = [
  { from: "evening", input: START, daypart: "late_night", window: "late", output: "2026-11-03T22:00" },
  { from: "late", input: "2026-11-03T23:30", daypart: "evening", window: "evening", output: START },
  { from: "after-work", input: "2026-11-03T17:45", daypart: "evening", window: "evening", output: START },
  { from: "evening", input: "2026-11-03T22:30", daypart: "late_night", window: "late", output: "2026-11-03T22:30" },
  { from: "late", input: "2026-11-03T22:30", daypart: "evening", window: "evening", output: "2026-11-03T22:30" },
  { from: "late", input: "2026-11-04T01:30", daypart: "evening", window: "evening", output: "2026-11-04T19:00" },
  { from: "evening", input: START, daypart: "daytime", window: null, output: START },
  { from: "evening", input: START, daypart: "get_home", window: null, output: START },
] as const;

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
    await editInput("#plan-name", "Captain");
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

it.each([false, true])("updates successive typed stop counts while preserving real picker override: %s", async (picker) => {
  pinClock();
  await mountComposer();
  await editInput("#plan-describe-first-query", "One pub in Clapham tonight");
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Plan it")!.click());
  await settle();
  await openTune();
  if (picker) {
    await editTuneControl("stops", "2");
    await editTuneControl("stops", "1");
  }
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(picker ? 1 : 6);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCount).toBe(picker ? 1 : 6);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCountSource).toBe(picker ? "picker" : "text");
  await remountComposer();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe(picker ? "1" : "6");
  await editInput("#plan-concierge-query", "Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(picker ? 1 : 6);
});

it.each([
  { preset: "late_night", expected: "2026-11-04T22:30" },
  { preset: "evening", expected: "2026-11-04T22:30" },
  { preset: "after_work", expected: "2026-11-04T17:30" },
])("keeps the displayed future date with no intake preset for $preset", async ({ preset, expected }) => {
  pinClock();
  generateWithServerContext();
  await generateFromDescription();
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.timeWindow ?? null).toBeNull();
  await editInput("#plan-time", "2026-11-04T22:30");
  await openTune();
  await editTuneControl("time", preset);
  expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).toBe(expected);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.startTime).toBe(expected);
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.exactStartIso).toBe(`${expected}:00.000Z`);
  await sortAgainFromTune();
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  const request = JSON.parse(String(post[1]?.body));
  const parsed = parsePlanGenerationIntake(request.intake, new Date(T0));
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) throw new Error(parsed.message);
  expect(parsed.value.handoff.timeWindow?.exactStartIso).toBe(`${expected}:00.000Z`);
  await remountComposer();
  expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).toBe(expected);
  await editInput("#plan-name", "Captain");
  expect(await saveRoute()).toMatchObject({ startTime: `${expected}:00.000Z`, context: { daypart: preset } });
});

it.each(["text", "picker"] as const)("keeps %s origin in both stores and out of the generation API", async (source) => {
  const advance = pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  await openTune();
  advance(1000);
  if (source === "picker") await editTuneControl("stops", "2");
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(source === "picker" ? 2 : 6);
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  const body = JSON.parse(String(post[1]?.body));
  expect(body.intake).not.toHaveProperty("stopCountSource");
  expect(body.context).not.toHaveProperty("stopCountSource");
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.stopCountSource).toBe(source);
});

it.each([
  { blocked: "localStorage", source: "text" },
  { blocked: "sessionStorage", source: "text" },
  { blocked: "localStorage", source: "picker" },
  { blocked: "sessionStorage", source: "picker" },
] as const)("recovers $source authority when $blocked writes fail", async ({ blocked, source }) => {
  const advance = pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  const oldLocal = readPlanIntakeDraftWithMetadata(localStorage);
  const oldSession = readPlanDraftEnvelope(sessionStorage);
  blockStorageWrites(blocked);
  await openTune();
  advance(1000);
  if (source === "picker") await editTuneControl("stops", "5");
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  await sortAgainFromTune();
  const count = source === "picker" ? 5 : 6;
  if (blocked === "localStorage") {
    expect(readPlanIntakeDraftWithMetadata(localStorage)).toEqual(oldLocal);
    expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ requestedStopCount: count, requestedStopCountSource: source });
  } else {
    expect(readPlanDraftEnvelope(sessionStorage)).toEqual(oldSession);
    expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers).toMatchObject({ stopCount: count, stopCountSource: source });
    expect(document.body.textContent).toContain("description could not be saved");
  }
  advance(2000);
  await remountComposer();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe(String(count));
  await editInput("#plan-concierge-query", "Two pubs in Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(source === "picker" ? 5 : 2);
});

it("retains in-memory picker origin and reports failure when both stores reject it", async () => {
  pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  blockStorageWrites("localStorage");
  blockStorageWrites("sessionStorage");
  await openTune();
  await editTuneControl("stops", "5");
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  expect(document.body.textContent).toContain("could not be saved");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(5);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ requestedStopCount: 1, requestedStopCountSource: "text" });
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers).toMatchObject({ stopCount: 1, stopCountSource: "text" });
});

it.each(["url", "session"] as const)("does not treat initial %s text as a picker event", async (channel) => {
  pinClock();
  if (channel === "url") window.history.replaceState({}, "", "/plan?describe=One%20pub%20in%20Clapham%20tonight");
  else sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query: "One pub in Clapham tonight" }));
  await mountComposer();
  await editInput("#plan-describe-first-query", "Six pubs in Clapham tonight");
  expect(document.querySelector<HTMLButtonElement>("[aria-label='Number of pub stops'] [aria-pressed='true']")?.textContent).toBe("6");
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Plan it")!.click());
  await settle();
  expect(reconciledGenerationContext().stopCount).toBe(6);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ requestedStopCount: 6, requestedStopCountSource: "text" });
});

it.each(["v1", "v2"] as const)("retains explicit picker priority after %s-only recovery", async (format) => {
  const advance = pinClock();
  seedTuneRoute("map-generated");
  blockStorageWrites("localStorage");
  const storage = sessionStorage;
  const rejectedKey = format === "v1" ? PLAN_DRAFT_V2_KEY : PLAN_DRAFT_KEY;
  vi.stubGlobal("sessionStorage", {
    getItem: storage.getItem.bind(storage),
    setItem: (key: string, value: string) => {
      if (key === rejectedKey) throw new DOMException("Storage is full", "QuotaExceededError");
      storage.setItem(key, value);
    },
    removeItem: storage.removeItem.bind(storage), clear: storage.clear.bind(storage),
    key: storage.key.bind(storage), get length() { return storage.length; },
  } satisfies Storage);
  await mountComposer();
  await openTune();
  await editTuneControl("stops", "6");
  await editTuneControl("stops", "3");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle();
  advance(1000);
  await editInput("#plan-title", "Our next night");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
    title: "Our next night", requestedStopCount: 3, requestedStopCountSource: "picker",
  });
  expect(storage.getItem(rejectedKey)).toBeNull();
  expect(readPlanIntakeDraftWithMetadata(localStorage)).toBeNull();
  advance(2000);
  await remountComposer();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("3");
  await editInput("#plan-concierge-query", "Five pubs in Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(3);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
    requestedStopCount: 3, requestedStopCountSource: "picker",
    stops: [{ venueId: "venue-a", venueName: "Pub A" }],
  });
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("3");
});

it.each(["text", "picker"] as const)("recovers %s origin from session without intake", async (source) => {
  pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  if (source === "picker") {
    await openTune();
    await editTuneControl("stops", "1");
  }
  localStorage.removeItem(PLAN_INTAKE_STORAGE_KEY);
  await remountComposer();
  await openTune();
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(source === "picker" ? 1 : 6);
});

it.each([
  { sessionAge: 0, intakeAge: 1, source: "picker", expected: 1 },
  { sessionAge: 1, intakeAge: 0, source: "text", expected: 6 },
  { sessionAge: 0, intakeAge: 0, source: "text", expected: 6 },
])("restores count and origin together for save ages $sessionAge/$intakeAge", async ({ sessionAge, intakeAge, source, expected }) => {
  const advance = pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  const session = readPlanDraftEnvelope(sessionStorage)!.draft;
  const intake = readPlanIntakeDraftWithMetadata(localStorage)!.draft;
  writePlanDraftEnvelope({ ...session, requestedStopCountSource: "text" }, "manual", sessionStorage, T0 + sessionAge);
  writePlanIntakeDraft({ ...intake, answers: { ...intake.answers, stopCountSource: "picker" } }, localStorage, T0 + intakeAge);
  advance(2);
  await remountComposer();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("1");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCountSource).toBe(source);
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(expected);
});

it.each(["unknown", "conflict", "legacy"] as const)("does not borrow local picker origin for a %s session request", async (mode) => {
  pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  const session = readPlanDraftEnvelope(sessionStorage)!.draft;
  const intake = readPlanIntakeDraftWithMetadata(localStorage)!.draft;
  writePlanDraftEnvelope({ ...session, requestedStopCountSource: undefined }, "manual", sessionStorage, T0);
  writePlanIntakeDraft({ ...intake, answers: { ...intake.answers, stopCountSource: "picker" } }, localStorage, T0);
  if (mode !== "unknown") sessionStorage.setItem("pubmaxx:plan-draft:v1", JSON.stringify({ ...session, requestedStopCountSource: "picker" }));
  if (mode === "legacy") {
    sessionStorage.removeItem("pubmax:plan-draft:v2");
    localStorage.removeItem(PLAN_ROUTE_DRAFT_KEY);
    localStorage.removeItem(PLAN_ROUTE_DRAFT_V2_KEY);
  }
  await remountComposer();
  if (mode !== "legacy") await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("1");
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((button) => button.textContent === (mode === "legacy" ? "Make a plan" : "Plan it again"))!.click());
  await settle();
  expect(reconciledGenerationContext().stopCount).toBe(6);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCountSource).toBe("text");
});

it.each([undefined, "unknown", "Picker", 1, {}, null])("keeps invalid or missing source unprivileged after reload: %s", async (source) => {
  pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  for (const key of ["pubmaxx:plan-draft:v1", "pubmax:plan-draft:v2"]) {
    const record = JSON.parse(sessionStorage.getItem(key)!);
    const draft = key.endsWith("v2") ? record.draft : record;
    draft.requestedStopCountSource = source;
    sessionStorage.setItem(key, JSON.stringify(record));
  }
  const intake = JSON.parse(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)!);
  intake.draft.answers.stopCountSource = source;
  localStorage.setItem(PLAN_INTAKE_STORAGE_KEY, JSON.stringify(intake));
  await remountComposer();
  expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
  await openTune();
  await editInput("#plan-concierge-query", "Six pubs in Clapham tonight");
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(6);
});

it("keeps deliberate add and remove counts distinct from picker events after reload", async () => {
  pinClock();
  await generateFromDescription("One pub in Clapham tonight");
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Add another stop")!.click());
  await settle();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ requestedStopCount: 2, requestedStopCountSource: "route-edit" });
  await remountComposer();
  await openTune();
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(2);
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Add another stop")!.click());
  await settle();
  await act(async () => document.querySelector<HTMLButtonElement>("[aria-label='Remove stop 2']")!.click());
  await settle();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ requestedStopCount: 1, requestedStopCountSource: "route-edit" });
  await remountComposer();
  await openTune();
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(1);
});

function generatedProofFixture(stopCount: 1 | 3 = 1) {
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

it.each([
  {selector:"#plan-title", value:"Our next night"},
  {selector:"#plan-name", value:"Sam"},
])("retains the generated route after a request-only $selector edit and reload", async ({selector,value}) => {
  const advance = pinClock();
  const generated = generatedProofFixture();
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(String(input).includes("/api/plans/generate") ? generated : []), {status:200,headers:{"content-type":"application/json"}}));
  await generateFromDescription();
  await editInput("#plan-name", "Captain");
  const originalRoute = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
  advance(1000);
  await editInput(selector, value);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalRoute);
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: "2026-11-03T12:00:01.000Z",
    draft: { routeReference: { savedAt: "2026-11-03T12:00:00.000Z", operationKey: "proof-operation" } },
  });
  expect(document.body.textContent).not.toContain("could not be saved");
  advance(2000);
  await remountComposer();
  expect(document.querySelector("#plan-lock-hint")?.textContent ?? "").not.toContain("Refresh the route");
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalRoute);
  expect(await saveRoute()).toMatchObject({ groundingProof: generated.groundingProof, context: generated.inferredContext });
});

it("prevents locking the prior three-stop route after confirming a new one-pub session Ask", async () => {
  const advance = pinClock();
  const generated = generatedProofFixture(3);
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(String(input).includes("/api/plans/generate") ? generated : []), {status:200,headers:{"content-type":"application/json"}}));
  await generateFromDescription();
  await editInput("#plan-name", "Captain");
  sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({query:"One pub in Clapham tonight"}));
  advance(1000);
  await remountComposer();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCount).toBe(1);
  await act(async () => document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit());
  const writes = fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans");
  expect(writes).toHaveLength(0);
  expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
});

async function generateProofRoute(stopCount: 1 | 3 = 1): Promise<ReturnType<typeof generatedProofFixture>> {
  const generated = generatedProofFixture(stopCount);
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
    String(input).includes("/api/plans/generate") ? generated : [],
  ), { status: 200, headers: { "content-type": "application/json" } }));
  await generateFromDescription();
  await editInput("#plan-name", "Captain");
  return generated;
}

it("keeps the missing-name guidance available without showing an error before a lock attempt", async () => {
  pinClock();
  const generated = generatedProofFixture(3);
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
    String(input).includes("/api/plans/generate") ? generated : [],
  ), { status: 200, headers: { "content-type": "application/json" } }));
  await generateFromDescription();
  const hint = document.querySelector<HTMLElement>("#plan-lock-hint");
  expect(hint?.classList.contains("planComposer__lockHint--quiet")).toBe(true);
  expect(lockButton().getAttribute("aria-describedby")).toBe("plan-lock-hint");
  await act(async () => document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit());
  expect(document.activeElement?.id).toBe("plan-name");
  expect(document.body.textContent).toContain("Add your name.");
});

function expectNoRouteSave(): void {
  expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans")).toHaveLength(0);
}

async function attemptRouteSave(): Promise<void> {
  await act(async () => { document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit(); });
  expectNoRouteSave();
}

function lockButton(): HTMLButtonElement {
  return [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((button) => button.textContent === "Lock it in")!;
}

// One Lock at a time owns the composer. While it runs the route cannot change
// under it, and a Lock the server refuses for its route or key leaves a route
// that must be refreshed, never one that sends the same refusal again.
describe("Lock owns the composer while it runs", () => {
  const creations = () => fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans");
  const generations = () => fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate"));
  const displayedStops = () => [...document.querySelectorAll(".planStop__name")].map((node) => node.textContent);
  const storedRoute = () => JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
  const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((candidate) => candidate.textContent?.includes(text));
  function pendingCreation(generated: { stops: { venueId: string; venueName: string }[]; groundingProof: string }) {
    let finish!: (response: Response) => void;
    const pending = new Promise<Response>((resolve) => { finish = resolve; });
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input) === "/api/plans") return pending;
      if (init?.method === "PATCH") return Response.json({});
      return Response.json(String(input).includes("/api/plans/generate") ? generated : []);
    });
    return finish;
  }
  const created = (stops: { venueId: string; venueName: string }[]) => Response.json({
    created: true, grounded: true, memberToken: "lock-host",
    plan: { plan: { id: "lock-plan", status: "draft" }, stops },
  });
  async function lockableRoute() {
    pinClock();
    const generated = await generateProofRoute(3);
    await vi.waitFor(() => expect(displayedStops()).toEqual(["Pub A", "Pub B", "Pub C"]));
    return generated;
  }

  it.each([true, false].flatMap((proofBound) => ["#plan-title", "#plan-name"].map((selector) => ({ proofBound, selector }))))(
    "handles a changed $selector after a lost response, proof bound: $proofBound",
    async ({ proofBound, selector }) => {
      pinClock();
      if (proofBound) {
        await generateProofRoute(3);
      } else {
        expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-new" }).accepted).toBe(true);
        writePlanIntakeDraft(skipRemainingPlanIntake(createPlanIntakeDraft()), localStorage, T0);
        fetchMock.mockImplementation(async () => Response.json([{ id: "venue-new", name: "New Pub" }]));
        await mountComposer();
        await editInput("#plan-title", "Our night");
      }
      await editInput("#plan-name", "Captain");
      fetchMock.mockImplementation(async (input) => {
        if (String(input) === "/api/plans") throw new TypeError("Response lost");
        return Response.json([{ id: "venue-new", name: "New Pub" }]);
      });
      await act(async () => lockButton().click());
      await vi.waitFor(() => expect(document.querySelector("#plan-composer-error")?.textContent).toContain("Response lost"));
      const firstKey = new Headers(creations()[0]![1]?.headers).get("idempotency-key");
      expect(firstKey).toEqual(expect.any(String));
      await remountComposer();
      await act(async () => lockButton().click());
      await vi.waitFor(() => expect(creations()).toHaveLength(2));
      expect(new Headers(creations()[1]![1]?.headers).get("idempotency-key")).toBe(firstKey);
      await vi.waitFor(() => expect(lockButton().disabled).toBe(false));
      await editInput(selector, "Changed request");
      await act(async () => lockButton().click());
      if (proofBound) {
        await vi.waitFor(() => {
          expect(document.querySelector("#plan-route-stale-title")).not.toBeNull();
          expect(storedRoute()).toMatchObject({ routeStale: true, groundingProof: null, createOperationKey: null });
        });
        expect(creations()).toHaveLength(2);
      } else {
        await vi.waitFor(() => expect(creations()).toHaveLength(3));
        const changedKey = new Headers(creations()[2]![1]?.headers).get("idempotency-key");
        expect(JSON.parse(String(creations()[2]![1]?.body))).toMatchObject({
          [selector === "#plan-title" ? "title" : "creatorName"]: "Changed request",
        });
        expect(changedKey).not.toBe(firstKey);
        await vi.waitFor(() => expect(lockButton().disabled).toBe(false));
        await act(async () => lockButton().click());
        await vi.waitFor(() => expect(creations()).toHaveLength(4));
        expect(new Headers(creations()[3]![1]?.headers).get("idempotency-key")).toBe(changedKey);
      }
    },
  );

  it.each(["Plan with the usual lot", "Cheap round"])("freezes the %s title writer during Lock", async (label) => {
    pinClock();
    rememberLastCrew(["Sam", "Alex"], "private-test-crew");
    expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-new" }).accepted).toBe(true);
    writePlanIntakeDraft(skipRemainingPlanIntake(createPlanIntakeDraft()), localStorage, T0);
    fetchMock.mockImplementation(async () => Response.json([{ id: "venue-new", name: "New Pub" }]));
    await mountComposer();
    const originalTitle = "Our night";
    await editInput("#plan-title", originalTitle);
    await editInput("#plan-name", "Captain");
    const finish = pendingCreation(generatedProofFixture());
    await act(async () => { document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit(); });
    await vi.waitFor(() => expect(creations()).toHaveLength(1));
    const writer = button(label)!;
    expect(writer).toBeDefined();
    expect(writer.disabled).toBe(true);
    await act(async () => writer.click());
    expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe(originalTitle);
    expect(JSON.parse(String(creations()[0]![1]?.body)).title).toBe(originalTitle);
    await act(async () => finish(Response.json({ error: "Try again" }, { status: 503 })));
    await vi.waitFor(() => expect(writer.disabled).toBe(false));
    if (label === "Cheap round") {
      await act(async () => writer.click());
      expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe(originalTitle);
      await editInput("#plan-title", "");
    }
    await act(async () => writer.click());
    expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).not.toBe(originalTitle);
  });

  it("freezes acceptance release during Lock and allows it after failure", async () => {
    const { generated } = await generateAcceptedRouteForLock();
    const heldRecords = acceptanceRecords();
    const finish = pendingCreation(generated);
    const release = button("Release this pub")!;
    expect(release.disabled).toBe(false);

    await act(async () => {
      lockButton().click();
      release.click();
    });
    await vi.waitFor(() => expect(creations()).toHaveLength(1));
    expect(release.disabled).toBe(true);
    await act(async () => release.click());
    expect(document.querySelector("[aria-label='Accepted plan context']")?.textContent).toContain("New Pub");
    expect(displayedStops()).toEqual(["New Pub", "Pub B", "Pub C"]);
    expect(acceptanceRecords()).toEqual(heldRecords);
    expect(JSON.parse(String(creations()[0]![1]?.body))).toMatchObject({
      groundingProof: generated.groundingProof,
      anchor: { venueId: "venue-new", source: "map-search", outcome: "route" },
    });

    await act(async () => finish(Response.json({ error: "Try again" }, { status: 503 })));
    await vi.waitFor(() => expect(release.disabled).toBe(false));
    await act(async () => release.click());
    expect(document.querySelector("[aria-label='Accepted plan context']")).toBeNull();
    expect(storedRoute()).toMatchObject({ groundingProof: null, planAnchor: null });
    expect(displayedStops()).toEqual(["New Pub", "Pub B", "Pub C"]);
  });

  it("freezes stop edits, and the Lock creates the route on screen", async () => {
    const generated = await lockableRoute();
    const finish = pendingCreation(generated);
    await act(async () => lockButton().click());
    await vi.waitFor(() => expect(creations()).toHaveLength(1));

    const remove = document.querySelector<HTMLButtonElement>("[aria-label='Remove stop 2']")!;
    expect(remove.closest("fieldset")?.disabled).toBe(true);
    await act(async () => remove.click());
    await settle();
    expect(displayedStops()).toEqual(["Pub A", "Pub B", "Pub C"]);
    expect(storedRoute()).toMatchObject({ routeStale: false, createOperationKey: "proof-operation" });

    await act(async () => finish(created(generated.stops)));
    await settle();
    const sent = JSON.parse(String(creations()[0]![1]?.body));
    expect(sent.stops.map((stop: { venueId: string }) => stop.venueId)).toEqual(["venue-a", "venue-b", "venue-c"]);
  });

  it("refuses a new route while a Lock runs", async () => {
    const generated = await lockableRoute();
    const finish = pendingCreation(generated);
    fetchMock.mockClear();
    await act(async () => lockButton().click());
    await vi.waitFor(() => expect(creations()).toHaveLength(1));
    expect(button("Tune details")?.disabled).toBe(true);
    await act(async () => { document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit(); });
    expect(creations()).toHaveLength(1);
    expect(generations()).toHaveLength(0);
    await act(async () => finish(created(generated.stops)));
    await settle();
  });

  it.each([
    { status: 422, body: { error: "Include the accepted pub for this route.", code: "PLAN_ANCHOR_REQUIRED" } },
    { status: 409, body: { error: "That request key was already used for a different Plan.", code: "PLAN_IDEMPOTENCY_CONFLICT" } },
  ])("a $status Lock leaves a route to refresh, and the refreshed route locks with its own key", async ({ status, body }) => {
    const generated = await lockableRoute();
    fetchMock.mockImplementation(async (input) => (String(input) === "/api/plans"
      ? Response.json(body, { status })
      : Response.json(String(input).includes("/api/plans/generate") ? generated : [])));
    fetchMock.mockClear();
    await act(async () => lockButton().click());
    await vi.waitFor(() => {
      expect(document.querySelector("#plan-route-stale-title")).not.toBeNull();
      expect(storedRoute()).toMatchObject({ routeStale: true, groundingProof: null, createOperationKey: null });
    });
    await act(async () => { document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit(); });
    expect(creations()).toHaveLength(1);

    const fresh = { ...generated, operationKey: "fresh-operation", groundingProof: `${generated.groundingProof}.fresh` };
    fetchMock.mockImplementation(async (input) => (String(input) === "/api/plans"
      ? created(fresh.stops)
      : Response.json(String(input).includes("/api/plans/generate") ? fresh : [])));
    await act(async () => button("Regenerate route")!.click());
    await vi.waitFor(() => expect(document.querySelector("#plan-route-stale-title")).toBeNull());
    await act(async () => lockButton().click());
    await vi.waitFor(() => expect(creations()).toHaveLength(2));
    expect(new Headers(creations()[1]![1]?.headers).get("idempotency-key")).toBe("fresh-operation");
  });
});

// The accepted preview contract separates saved candidates from permission to lock.
// A later exact-time edit must preserve the candidates' date without a false warning.
it.each(["saved", "rejected", "discarded"] as const)(
  "reports stale preview persistence after an exact-time edit when route writes are %s",
  async (mode) => {
    const advance = pinClock();
    await generateProofRoute(3);
    await editInput("#plan-time", "2026-11-03T20:00");
    await openTune();
    advance(1000);
    await sortAgainFromTune();
    expect(lockButton().getAttribute("aria-disabled")).toBeNull();
    const accepted = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
    expect(accepted).toMatchObject({
      savedAt: "2026-11-03T12:00:01.000Z", routeStale: false,
      groundingProof: generatedProofFixture(3).groundingProof, createOperationKey: "proof-operation",
    });
    const local = localStorage;
    const keys = [PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY];
    if (mode === "rejected") rejectRouteWrites(keys);
    if (mode === "discarded") vi.stubGlobal("localStorage", {
      getItem: local.getItem.bind(local),
      setItem: (key: string, value: string) => { if (!keys.includes(key)) local.setItem(key, value); },
      removeItem: local.removeItem.bind(local), clear: local.clear.bind(local),
      key: local.key.bind(local), get length() { return local.length; },
    } satisfies Storage);
    advance(2000);
    await editInput("#plan-time", "2026-11-03T21:00");
    expect(lockButton().getAttribute("aria-disabled")).toBe("true");
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      savedAt: "2026-11-03T12:00:02.000Z", draft: { startTime: "2026-11-03T21:00", routeReference: null },
    });
    expect(JSON.parse(sessionStorage.getItem(PLAN_DRAFT_KEY)!))
      .toMatchObject({ creatorName: "Captain", startTime: "2026-11-03T21:00", routeReference: null });
    expect(JSON.parse(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)!).draft)
      .toMatchObject({ creatorName: "Captain", startTime: "2026-11-03T21:00", routeReference: null });
    expect(readPlanIntakeDraftWithMetadata()?.savedAt).toBe("2026-11-03T12:00:02.000Z");
    const preview = JSON.parse(local.getItem(PLAN_ROUTE_DRAFT_KEY)!);
    expect(preview).toEqual({ ...accepted, routeStale: mode === "saved" });
    const warning = "route details, checks and starting pub could not be saved";
    if (mode === "saved") expect.soft(document.body.textContent).not.toContain("could not be saved");
    else expect.soft(document.body.textContent).toContain(warning);
    await attemptRouteSave();
    advance(3000);
    await remountComposer();
    expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Captain");
    expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).toBe("2026-11-03T21:00");
    expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent))
      .toEqual(["Pub A", "Pub B", "Pub C"]);
    expect(lockButton().getAttribute("aria-disabled")).toBe("true");
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeNull();
    if (mode === "saved") {
      expect(document.body.textContent).not.toContain("could not be saved");
      expect(JSON.parse(local.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
        savedAt: accepted.savedAt, routeStale: true, groundingProof: null, createOperationKey: null,
      });
    }
    await attemptRouteSave();
  },
);

it.each(["both", "session-only", "local-only", "intake-only", "neither"] as const)(
  "reports request persistence independently of its retained route: %s", async (available) => {
    const advance = pinClock();
    const generated = await generateProofRoute();
    const originalRoute = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
    const session = available === "local-only" || available === "intake-only" || available === "neither"
      ? blockStorageWrites("sessionStorage") : sessionStorage;
    const local = available === "session-only" || available === "neither" ? blockStorageWrites("localStorage")
      : available === "intake-only" ? rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]) : localStorage;
    advance(1000);
    await editInput("#plan-title", "Our next night");
    expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalRoute);
    if (available === "both" || available === "local-only" || available === "intake-only") {
      expect(readPlanIntakeDraftWithMetadata(local)).toMatchObject({
        savedAt: "2026-11-03T12:00:01.000Z",
        routeReference: { savedAt: "2026-11-03T12:00:00.000Z", operationKey: "proof-operation" },
      });
    }
    expect(readPlanDraftEnvelope(session)?.draft.title).toBe(available === "both" || available === "session-only" ? "Our next night" : "Tonight, sorted");
    if (available === "both" || available === "session-only") {
      expect(document.body.textContent).not.toContain("could not be saved");
    } else {
      expect(document.body.textContent).toContain("could not be saved");
    }
    advance(2000);
    await remountComposer();
    expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
    expect((await saveRoute()).groundingProof).toBe(generated.groundingProof);
  },
);

it.each([false, true])("does not attach a same-ID older route after a failed new route save, session blocked: %s", async (sessionBlocked) => {
  const advance = pinClock();
  await generateProofRoute();
  const oldRoute = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
  const local = rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]);
  if (sessionBlocked) blockStorageWrites("sessionStorage");
  advance(1000);
  await openTune();
  const replacement = {
    ...generatedProofFixture(), operationKey: "replacement-operation",
    inferredContext: { ...GENERATED.inferredContext, transportConstraints: ["walking"] },
  };
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(replacement), { status: 200, headers: { "content-type": "application/json" } }));
  await sortAgainFromTune();
  expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(oldRoute);
  expect(document.body.textContent).toContain("could not be saved");
  if (!sessionBlocked) expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeUndefined();
  advance(2000);
  await remountComposer();
  expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
  await editInput("#plan-time", START);
  expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
  await attemptRouteSave();
});

it.each(["v1", "v2", "local-blocked"] as const)(
  "retains the complete session-only request across reloads: %s",
  async (format) => {
    const advance = pinClock();
    seedReadableBlankHostRequest();
    localStorage.clear();
    blockStorageWrites("localStorage");
    await mountComposer();
    advance(1000);
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent === "Make a plan")!.click());
    await settle();
    const saved = readPlanDraftEnvelope(sessionStorage)!;
    expect(saved.draft.requestIntake).toMatchObject({ answers: { stopCount: 3, groupSize: 6,
      area: "clapham", timeWindow: "evening", exactStartIso: "2026-11-03T19:00:00.000Z",
      budget: "value", budgetLimitPence: 3500, accessibilityNeeds: ["step-free"] } });
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();
    if (format === "v1") sessionStorage.removeItem(PLAN_DRAFT_V2_KEY);
    if (format !== "local-blocked") vi.unstubAllGlobals();
    vi.stubGlobal("fetch", fetchMock);
    for (const offset of [2000, 3000]) {
      advance(offset);
      await remountComposer();
      expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestIntake).toEqual(saved.draft.requestIntake);
      expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(["Pub A"]);
    }
    const generationCount = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).length;
    expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("3");
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")]
      .find((button) => button.textContent === "Make a plan")!.click());
    await settle();
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate"))).toHaveLength(generationCount + 1);
    expect(reconciledGenerationContext()).toMatchObject({ stopCount: 3, groupSize: 6,
      accessibility: ["step-free"], nightArea: "clapham", daypart: "evening",
      budget: "value", budgetLimitPence: 3500, zeroProof: false });
  },
);

it("assigns a new reference to a successful same-ID generation without redating unchanged copies", async () => {
  const advance = pinClock();
  await generateProofRoute();
  await openTune();
  advance(1000);
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ ...generatedProofFixture(), operationKey: "replacement-operation" }), { status: 200, headers: { "content-type": "application/json" } }));
  await sortAgainFromTune();
  const route = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
  const writerDate = JSON.parse(route!).savedAt;
  expect(Date.parse(writerDate)).toBeGreaterThan(T0);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toEqual({ savedAt: writerDate, operationKey: "replacement-operation" });
  advance(2000);
  await remountComposer();
  advance(3000);
  await remountComposer();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(route);
  expect((await saveRoute()).groundingProof).toBe(generatedProofFixture().groundingProof);
});

it.each([false, true])("keeps six requested stops through untouched reloads with a saved anchor: %s", async (anchored) => {
  const advance = pinClock();
  const intake = skipRemainingPlanIntake(createPlanIntakeDraft());
  expect(writePlanIntakeDraft({ ...intake, answers: { ...intake.answers, stopCount: 6 } }, localStorage, T0)).toBe(true);
  const request = {
    title: "Night", creatorName: "Captain", startTime: START, conciergeQuery: "Clapham tonight",
    requestedStopCount: 6, stops: [{ key: 1, venueId: "venue-a", venueName: "Pub A" }],
    ...(anchored ? { acceptedAnchor: {
      venueId: "venue-a", source: "near", cityId: "london", acceptedArea: null, startsAt: null,
      expiresAt: new Date(T0 + 60_000).toISOString(),
    } } : {}),
  };
  const sessionBytes = JSON.stringify(request);
  sessionStorage.setItem(PLAN_DRAFT_KEY, sessionBytes);
  const intakeBytes = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({ legacy: true, savedAt: null });
  expect(readPlanningIntent({ storage: sessionStorage })).toBeNull();
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.stopCount).toBe(6);

  advance(1000);
  await mountComposer();
  for (const offset of [2000, 3000]) {
    if (!document.querySelector("#plan-context-stops")) await openTune();
    expect.soft(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("6");
    expect.soft(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
    expect.soft(Boolean(document.querySelector("[aria-label='Accepted plan context']"))).toBe(anchored);
    expect.soft(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();
    expect.soft(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBeNull();
    expect.soft(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intakeBytes);
    expect.soft(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(sessionBytes);
    expect.soft(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBeNull();
    advance(offset);
    await remountComposer();
  }

  await editInput("#plan-title", "Our next night");
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    legacy: false,
    savedAt: "2026-11-03T12:00:03.000Z",
    draft: { title: "Our next night", requestedStopCount: 6 },
  });
});

it.each([
  { acceptedOffset: 1000, intakeOffset: 0 },
  { acceptedOffset: 0, intakeOffset: 1000 },
])("preserves acceptance and intake dates ($acceptedOffset / $intakeOffset) until a real edit", async ({
  acceptedOffset, intakeOffset,
}) => {
  const advance = pinClock();
  const generated = {
    ...generatedProofFixture(), grounded: true, outcome: "anchor-only",
    anchored: true, anchorVenueId: "venue-a", anchorSource: "near",
  };
  fetchMock.mockImplementation(async (input) => Response.json(String(input).includes("/api/plans/generate")
    ? generated : [{ id: "venue-a", name: "Pub A" }]));
  const intake = skipRemainingPlanIntake(createPlanIntakeDraft());
  expect(writePlanIntakeDraft({ ...intake, answers: { ...intake.answers, stopCount: 6 } },
    localStorage, T0 + intakeOffset)).toBe(true);
  const initialIntakeBytes = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
  advance(acceptedOffset);
  const accepted = writePlanningIntent({
    source: "near", cityId: "london", acceptedVenueId: "venue-a", acceptedArea: null, startsAt: null,
    displayEvidence: { kind: "directory", observedAt: null },
  }, { storage: sessionStorage, now: T0 + acceptedOffset });
  expect(accepted).not.toBeNull();

  advance(2000);
  await mountComposer();
  expect(readPlanningIntent({ storage: sessionStorage })).toEqual(accepted);
  expect(document.querySelector("[aria-label='Accepted plan context']")?.textContent).toContain("Pub A");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.acceptedAnchor)
    .toMatchObject({ venueId: "venue-a", source: "near", cityId: "london" });
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: "2026-11-03T12:00:01.000Z", draft: { requestedStopCount: 6 },
  });
  expect(readPlanIntakeDraftWithMetadata(localStorage)).toMatchObject({
    savedAt: new Date(T0 + intakeOffset).toISOString(),
    expiresAt: new Date(T0 + intakeOffset + 24 * 60 * 60 * 1000).toISOString(),
    draft: { answers: { stopCount: 6 } },
  });
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(initialIntakeBytes);
  const sessionV1 = sessionStorage.getItem(PLAN_DRAFT_KEY);
  const sessionV2 = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
  const intakeBytes = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();

  advance(3000);
  await remountComposer();
  expect(readPlanningIntent({ storage: sessionStorage })).toEqual(accepted);
  expect(document.querySelector("[aria-label='Accepted plan context']")?.textContent).toContain("Pub A");
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("6");
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(sessionV1);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(sessionV2);
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(intakeBytes);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBeNull();

  advance(4000);
  const query = "One pub in Clapham tonight";
  await editInput("#plan-concierge-query", query);
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: "2026-11-03T12:00:04.000Z", draft: { conciergeQuery: query },
  });
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.savedAt).toBe("2026-11-03T12:00:04.000Z");
  const makePlan = [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((button) => button.textContent === "Make a plan")!;
  await act(async () => { makePlan.click(); });
  await settle();
  const posts = fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans/generate");
  expect(posts).toHaveLength(1);
  expect(JSON.parse(String(posts[0]?.[1]?.body))).toMatchObject({
    query, cityId: "london", anchor: { venueId: "venue-a", source: "near" },
  });
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toEqual({
    savedAt: "2026-11-03T12:00:04.000Z", operationKey: generated.operationKey,
  });
  expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
    savedAt: "2026-11-03T12:00:04.000Z", groundingProof: generated.groundingProof, routeStale: false,
  });
});

it.each(["expired", "invalid", "read refused"] as const)(
  "persists a fresh acceptance without writing shared storage when intake is %s",
  async (condition) => {
    const advance = pinClock();
    const local = localStorage;
    const completed = skipRemainingPlanIntake(createPlanIntakeDraft());
    const originalIntake = { ...completed, answers: { ...completed.answers, stopCount: 6 as const } };
    if (condition === "invalid") local.setItem(PLAN_INTAKE_STORAGE_KEY, "invalid");
    else expect(writePlanIntakeDraft(originalIntake, local,
      condition === "expired" ? T0 - 24 * 60 * 60 * 1000 : T0)).toBe(true);
    const originalBytes = local.getItem(PLAN_INTAKE_STORAGE_KEY);
    const writes: string[] = [];
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => {
        if (condition === "read refused" && key === PLAN_INTAKE_STORAGE_KEY) throw new Error("Storage read refused");
        return local.getItem(key);
      },
      setItem: (key: string, value: string) => { writes.push(key); local.setItem(key, value); },
      removeItem: local.removeItem.bind(local), clear: local.clear.bind(local),
      key: local.key.bind(local), get length() { return local.length; },
    } satisfies Storage);
    const accepted = writePlanningIntent({
      source: "near", cityId: "london", acceptedVenueId: "venue-a", acceptedArea: null, startsAt: null,
      displayEvidence: { kind: "directory", observedAt: null },
    }, { storage: sessionStorage, now: T0 });
    expect(accepted).not.toBeNull();
    fetchMock.mockImplementation(async () => Response.json([{ id: "venue-a", name: "Pub A" }]));
    advance(1000);
    await mountComposer();
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      savedAt: accepted?.acceptedAt, draft: { acceptedAnchor: { venueId: "venue-a", expiresAt: accepted?.expiresAt } },
    });
    expect(document.querySelector("[aria-label='Accepted plan context']")?.textContent).toContain("Pub A");
    expect(writes).not.toContain(PLAN_INTAKE_STORAGE_KEY);
    expect(writes).not.toContain(PLAN_ROUTE_DRAFT_KEY);
    expect(writes).not.toContain(PLAN_ROUTE_DRAFT_V2_KEY);
    expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(originalBytes);
  },
);

it("keeps a newer shared intake when a held pub name arrives late", async () => {
  const advance = pinClock();
  const initial = skipRemainingPlanIntake(createPlanIntakeDraft());
  const six = { ...initial, answers: { ...initial.answers, stopCount: 6 as const } };
  expect(writePlanIntakeDraft(six, localStorage, T0)).toBe(true);
  expect(writePlanningIntent({
    source: "near", cityId: "london", acceptedVenueId: "venue-a", acceptedArea: null, startsAt: null,
    displayEvidence: { kind: "directory", observedAt: null },
  }, { storage: sessionStorage, now: T0 })).not.toBeNull();
  const venueIndex = Promise.withResolvers<Response>();
  fetchMock.mockImplementation(async () => venueIndex.promise);
  await mountComposer();
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes("venues_slim"))).toBe(true);
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("6");
  const initialSession = sessionStorage.getItem(PLAN_DRAFT_V2_KEY);
  expect(initialSession).not.toBeNull();

  advance(1000);
  const five = { ...initial, answers: { ...initial.answers, stopCount: 5 as const, stopCountSource: "picker" as const } };
  expect(writePlanIntakeDraft(five, localStorage, T0 + 1000)).toBe(true);
  const otherTab = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
  advance(2000);
  await act(async () => { venueIndex.resolve(Response.json([{ id: "venue-a", name: "Pub A" }])); });
  await settle();
  expect(document.querySelector("[aria-label='Accepted plan context']")?.textContent).toContain("Pub A");
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(otherTab);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(initialSession);

  advance(3000);
  await editTuneControl("stops", "4");
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(otherTab);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(initialSession);
  expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
  await remountComposer();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("5");
});

it.each([
  { edit: "reorder", names: ["Pub A", "Pub C", "Pub B"] },
  { edit: "remove", names: ["Pub A", "Pub C"] },
] as const)("saves the ordered route after a middle-stop $edit", async ({ edit, names }) => {
  const advance = pinClock();
  const generated = await generateProofRoute(3);
  advance(1000);
  if (edit === "reorder") {
    const middle = [...document.querySelectorAll<HTMLElement>(".planStop__open")][1]!;
    await act(async () => {
      middle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
    });
  } else {
    const remove = document.querySelector<HTMLButtonElement>("[aria-label='Remove stop 2']")!;
    await act(async () => { remove.click(); });
  }
  await settle();
  const displayedStops = () => [...document.querySelectorAll(".planStop__name")].map((node) => node.textContent);
  expect(displayedStops()).toEqual(names);
  const savedAt = "2026-11-03T12:00:01.000Z";
  const stored = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
  const reference = readPlanDraftEnvelope(sessionStorage)?.draft.routeReference;
  if (edit === "reorder") {
    expect(stored).toMatchObject({
      savedAt, routeStale: false, groundingProof: generated.groundingProof, createOperationKey: generated.operationKey,
    });
    expect(reference).toEqual({ savedAt, operationKey: generated.operationKey });
    expect(lockButton().getAttribute("aria-disabled")).toBeNull();
  } else {
    expect(stored).toMatchObject({ savedAt, routeStale: true, groundingProof: null, createOperationKey: null });
    expect(reference).toBeNull();
    expect(lockButton().getAttribute("aria-disabled")).toBe("true");
  }
  expect(document.body.textContent).not.toContain("could not be saved");
  advance(2000);
  await remountComposer();
  expect(displayedStops()).toEqual(names);
  expect(document.body.textContent).not.toContain("could not be saved");
  if (edit === "reorder") {
    expect(lockButton().getAttribute("aria-disabled")).toBeNull();
    expect(await saveRoute()).toMatchObject({
      groundingProof: generated.groundingProof,
      stops: [{ venueId: "venue-a" }, { venueId: "venue-c" }, { venueId: "venue-b" }],
    });
    const creation = fetchMock.mock.calls.find(([input]) => String(input) === "/api/plans");
    expect(new Headers(creation?.[1]?.headers).get("idempotency-key")).toBe(generated.operationKey);
  } else {
    expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
    await attemptRouteSave();
  }
});

it.each(["cleared", "V2 read refused", "equal-time pair changed"] as const)(
  "does not copy a stale preview if its current local authority was %s",
  async (condition) => {
    const advance = pinClock();
    const local = localStorage;
    expect(transferGeneratedRouteToDraft(generatedProofFixture(), local, "plan-generated", T0)).toBe(true);
    const expected = {
      v1: local.getItem(PLAN_ROUTE_DRAFT_KEY),
      v2: local.getItem(PLAN_ROUTE_DRAFT_V2_KEY),
    };
    expect(writePlanDraftEnvelope({
      title: "Session night", creatorName: "Captain", startTime: START, conciergeQuery: "One pub in Clapham tonight",
      stops: [{ key: 1, venueId: "venue-b", venueName: "Pub B" }],
      requestedStopCount: 1, routeReference: null,
    }, "manual", sessionStorage, T0 + 1000)).toMatchObject({ v1: true, v2: true });
    let pairs = 0;
    let interrupted = false;
    const routeWrites: string[] = [];
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => {
        if (key === PLAN_ROUTE_DRAFT_KEY && ++pairs === 2) {
          if (condition === "cleared") {
            clearPersistedPlanDrafts({ routeDraft: local });
            interrupted = true;
          }
          if (condition === "equal-time pair changed") {
            interrupted = transferGeneratedRouteToDraft({
              ...generatedProofFixture(), operationKey: "equal-time-replacement",
              stops: [{ venueId: "venue-c", venueName: "Pub C" }],
            }, local, "plan-generated", T0 + 1000);
          }
          expected.v1 = local.getItem(PLAN_ROUTE_DRAFT_KEY);
          expected.v2 = local.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
        }
        if (key === PLAN_ROUTE_DRAFT_V2_KEY && pairs === 2 && condition === "V2 read refused") {
          interrupted = true;
          throw new Error("Storage read refused");
        }
        return local.getItem(key);
      },
      setItem: (key: string, value: string) => {
        if (key === PLAN_ROUTE_DRAFT_KEY || key === PLAN_ROUTE_DRAFT_V2_KEY) routeWrites.push(key);
        local.setItem(key, value);
      },
      removeItem: local.removeItem.bind(local), clear: local.clear.bind(local),
      key: local.key.bind(local), get length() { return local.length; },
    } satisfies Storage);

    advance(2000);
    await mountComposer();
    expect(interrupted).toBe(true);
    expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub B");
    expect(document.querySelector("#plan-route-stale-title")?.textContent).toBe("This route needs a refresh");
    expect(routeWrites).toEqual([]);
    expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(expected.v1);
    expect(local.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(expected.v2);
    if (condition === "cleared") expect(expected).toEqual({ v1: null, v2: null });
    if (condition === "equal-time pair changed") {
      expect(reconcilePlanRouteDrafts(expected.v2, expected.v1, T0 + 2000)).toMatchObject({
        conflicting: false, ambiguous: false,
        envelope: { savedAt: "2026-11-03T12:00:01.000Z", value: { operationKey: "equal-time-replacement" } },
      });
    }

    await openTune();
    advance(3000);
    await sortAgainFromTune();
    if (condition === "V2 read refused") {
      expect(routeWrites).toContain(PLAN_ROUTE_DRAFT_KEY);
      expect(JSON.parse(local.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
        savedAt: "2026-11-03T12:00:03.000Z", routeStale: false, groundingProof: GENERATED.groundingProof,
      });
    } else {
      expect(routeWrites).toEqual([]);
      expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(expected.v1);
      expect(local.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(expected.v2);
      expect(document.body.textContent).toContain("The saved planning request changed");
    }
  },
);

it("does not claim the stops survived when a newer valid route wins the next reload", async () => {
  const advance = pinClock();
  await generateProofRoute(3);
  const local = localStorage;
  const originalSession = [sessionStorage.getItem(PLAN_DRAFT_KEY), sessionStorage.getItem(PLAN_DRAFT_V2_KEY)];
  const competing = {
    ...generatedProofFixture(3), operationKey: "competing-operation",
    stops: [
      { venueId: "venue-d", venueName: "Pub D" },
      { venueId: "venue-e", venueName: "Pub E" },
      { venueId: "venue-f", venueName: "Pub F" },
    ],
  };
  let replacementWritten = false;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => {
      if (key === PLAN_ROUTE_DRAFT_KEY && !replacementWritten) {
        advance(2000);
        replacementWritten = transferGeneratedRouteToDraft(competing, local, "plan-generated", T0 + 2000);
      }
      return local.getItem(key);
    },
    setItem: local.setItem.bind(local), removeItem: local.removeItem.bind(local),
    clear: local.clear.bind(local), key: local.key.bind(local), get length() { return local.length; },
  } satisfies Storage);

  advance(1000);
  await editInput("#plan-title", "Our edited night");
  expect(replacementWritten).toBe(true);
  expect([sessionStorage.getItem(PLAN_DRAFT_KEY), sessionStorage.getItem(PLAN_DRAFT_V2_KEY)]).toEqual(originalSession);
  expect(document.body.textContent).toContain("Your plan details could not be saved on this device");
  expect(document.body.textContent).not.toContain("Your stops were saved");
  const originalV1 = local.getItem(PLAN_ROUTE_DRAFT_KEY);
  const originalV2 = local.getItem(PLAN_ROUTE_DRAFT_V2_KEY);

  advance(3000);
  await remountComposer();
  expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(["Pub D", "Pub E", "Pub F"]);
  expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalV1);
  expect(local.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(originalV2);
});

it.each([
  { format: "equal-time", sessionWins: false, sameStops: false },
  { format: "undated V1", sessionWins: false, sameStops: false },
  { format: "equal-time", sessionWins: true, sameStops: false },
  { format: "equal-time", sessionWins: true, sameStops: true },
])("respects $format local ambiguity with Session winner $sessionWins and same stops $sameStops", async ({
  format, sessionWins, sameStops,
}) => {
  const advance = pinClock();
  const generated = generatedProofFixture();
  expect(transferGeneratedRouteToDraft(generated, localStorage, "plan-generated", T0)).toBe(true);
  const originalV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)!;
  expect(transferGeneratedRouteToDraft({ ...generated, operationKey: "conflicting-operation" },
    localStorage, "plan-generated", T0)).toBe(true);
  localStorage.setItem(PLAN_ROUTE_DRAFT_V2_KEY, originalV2);
  if (format === "undated V1") {
    const v1 = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
    delete v1.savedAt;
    localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify(v1));
  }
  const originalV1 = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!;
  expect(reconcilePlanRouteDrafts(originalV2, originalV1, T0)).toMatchObject({ ambiguous: true, conflicting: true });
  expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
  const selectedName = sessionWins && !sameStops ? "Pub B" : "Pub A";
  const selectedArea = sameStops ? "piccadilly-soho" : "clapham";
  if (sessionWins) {
    expect(writePlanDraftEnvelope({
      title: "Session night", creatorName: "Captain", startTime: START, conciergeQuery: "One pub in Clapham tonight",
      stops: [{ key: 1, venueId: sameStops ? "venue-a" : "venue-b", venueName: selectedName }],
      requestedStopCount: 1, routeReference: null, explicitNightContext: { nightArea: selectedArea, stopCount: 1 },
    }, "manual", sessionStorage, T0 + 1000)).toMatchObject({ v1: true, v2: true });
  }

  rememberPlanHostName(localStorage, "Captain");
  advance(2000);
  await mountComposer();
  expect(document.querySelector(".planStop__name")?.textContent).toBe(selectedName);
  expect(document.querySelector("#plan-route-stale-title")?.textContent).toBe("This route needs a refresh");
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(originalV2);
  if (sessionWins) {
    expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
      savedAt: "2026-11-03T12:00:01.000Z", explicitNightContext: { nightArea: selectedArea, stopCount: 1 },
      nightContext: null, groundingProof: null, createOperationKey: null, routeStale: true,
    });
  } else expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalV1);
  advance(3000);
  await remountComposer();
  expect(document.querySelector(".planStop__name")?.textContent).toBe(selectedName);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(originalV2);
  if (!sessionWins) expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalV1);
  await attemptRouteSave();
  if (sameStops) {
    sessionStorage.clear();
    advance(4000);
    await remountComposer();
    expect(document.querySelector(".planStop__name")?.textContent).toBe(selectedName);
    expect(document.querySelector("#plan-route-stale-title")?.textContent).toBe("This route needs a refresh");
    await openTune();
    expect(document.querySelector<HTMLSelectElement>("#plan-context-area")?.value).toBe(selectedArea);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(originalV2);
  }
});

it("retains an undated local route with no request records through untouched reloads", async () => {
  const advance = pinClock();
  const generated = await generateProofRoute(3);
  const legacy = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
  delete legacy.savedAt;
  localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify(legacy));
  localStorage.removeItem(PLAN_ROUTE_DRAFT_V2_KEY);
  localStorage.removeItem(PLAN_INTAKE_STORAGE_KEY);
  sessionStorage.removeItem(PLAN_DRAFT_KEY);
  sessionStorage.removeItem(PLAN_DRAFT_V2_KEY);
  rememberPlanHostName(localStorage, "Captain");

  for (const offset of [1000, 2000]) {
    advance(offset);
    await remountComposer();
    expect.soft(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBeNull();
    expect.soft(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBeNull();
    expect.soft(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBeNull();
    const route = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
    expect.soft(route.savedAt).toBeUndefined();
    expect.soft(route).toMatchObject({
      groundingProof: generated.groundingProof, nightContext: { nightArea: "clapham", stopCount: 3 }, routeStale: false,
    });
    expect.soft(lockButton().getAttribute("aria-disabled")).toBeNull();
  }
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-area")?.value).toBe("clapham");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle();
  expect(await saveRoute()).toMatchObject({ groundingProof: generated.groundingProof, context: { nightArea: "clapham", stopCount: 3 } });
});

it.each(["dated", "undated"] as const)("preserves a %s candidate date through repeated preview recovery", async (format) => {
  const advance = pinClock();
  await generateProofRoute();
  await openTune();
  advance(1000);
  await editTuneControl("time", "daytime");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle();
  advance(2000);
  await editInput("#plan-title", "Our next night");
  const preview = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
  expect(typeof preview.savedAt).toBe("string");
  expect(Date.parse(preview.savedAt)).toBeLessThan(T0 + 3000);
  const expectedDate = format === "dated" ? preview.savedAt : undefined;
  if (format === "undated") {
    delete preview.savedAt;
    localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify(preview));
    localStorage.removeItem(PLAN_ROUTE_DRAFT_V2_KEY);
  }
  for (const offset of [3000, 4000]) {
    advance(offset);
    await remountComposer();
    expect.soft(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!).savedAt,
      "Recovery preserves the candidate writer date").toBe(expectedDate);
    expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeNull();
    await attemptRouteSave();
  }
});

it.each(["both", "v1", "v2"] as const)(
  "keeps the selected Session candidate date without borrowing route proof: %s",
  async (format) => {
    const advance = pinClock();
    await generateProofRoute();
    const draft = readPlanDraftEnvelope(sessionStorage)!.draft;
    expect(writePlanDraftEnvelope({ ...draft, routeReference: null,
      stops: [{ key: 1, venueId: "venue-b", venueName: "Pub B" }],
    }, "manual", sessionStorage, T0 + 1000)).toMatchObject({ v1: true, v2: true });
    if (format === "v1") sessionStorage.removeItem(PLAN_DRAFT_V2_KEY);
    if (format === "v2") sessionStorage.removeItem(PLAN_DRAFT_KEY);
    blockStorageWrites("sessionStorage");
    advance(2000);
    await remountComposer();
    const route = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
    // An undated or uncorroborated request cannot replace a dated route.
    expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent))
      .toEqual([format === "both" ? "Pub B" : "Pub A"]);
    expect(route.savedAt).toBe(format === "both" ? "2026-11-03T12:00:01.000Z" : "2026-11-03T12:00:00.000Z");
    if (format === "both") {
      expect(route).toMatchObject({ nightContext: null, routeNight: null, groundingProof: null,
        createOperationKey: null, planAnchor: null, routeRevision: null, routeStale: true });
      await attemptRouteSave();
    }
  },
);

it("blocks the old submit handler before the session Ask's deferred state update", async () => {
  pinClock();
  await generateProofRoute(3);
  const session = sessionStorage;
  session.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query: "One pub in Clapham tonight" }));
  let attempted = false;
  vi.stubGlobal("sessionStorage", {
    getItem: (key: string) => {
      const value = session.getItem(key);
      if (key === ASK_PLAN_DRAFT_STORAGE_KEY && value) queueMicrotask(() => {
        attempted = true;
        document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit();
      });
      return value;
    },
    setItem: session.setItem.bind(session), removeItem: session.removeItem.bind(session),
    clear: session.clear.bind(session), key: session.key.bind(session), get length() { return session.length; },
  } satisfies Storage);
  await remountComposer();
  expect(attempted).toBe(true);
  expectNoRouteSave();
  expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
});

it.each(["empty", "anchor-conflict", "failure", "unsupported"] as const)(
  "revokes the old route before the first automatic URL request ends with %s", async (outcome) => {
    const advance = pinClock();
    await generateProofRoute(3);
    advance(1000);
    const query = outcome === "unsupported" ? "One pub in Hackney tonight" : "One pub in Clapham tonight";
    window.history.replaceState({}, "", `/plan?query=${encodeURIComponent(query)}`);
    let attemptedDuringRequest = false;
    fetchMock.mockImplementation(async (input) => {
      if (!String(input).includes("/api/plans/generate")) return new Response("[]", { status: 200 });
      attemptedDuringRequest = true;
      document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit();
      return new Response(JSON.stringify(outcome === "anchor-conflict"
        ? { outcome: "anchor-conflict", message: "Keep this pub" } : { stops: [] }), { status: outcome === "failure" ? 503 : 200, headers: { "content-type": "application/json" } });
    });
    await remountComposer();
    expect(attemptedDuringRequest).toBe(outcome !== "unsupported");
    expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
    expect(document.querySelector("#plan-route-stale-title")?.textContent).toContain("This route needs a refresh");
    await attemptRouteSave();
  },
);

it("retains the accepted pub while a fresh session Ask makes its route an unverified preview", async () => {
  const advance = pinClock();
  const generated = await generateProofRoute(3);
  expect(transferGeneratedRouteToDraft({ ...generated, outcome: "route", anchorVenueId: "venue-a", anchorSource: "map-search" }, localStorage, "plan-generated", T0)).toBe(true);
  const draft = readPlanDraftEnvelope(sessionStorage)!.draft;
  writePlanDraftEnvelope({ ...draft, acceptedAnchor: {
    venueId: "venue-a", source: "map-search", cityId: "london", acceptedArea: null, startsAt: null,
    expiresAt: new Date(T0 + 3_600_000).toISOString(),
  } }, "planning-intent", sessionStorage, T0);
  sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query: "One pub in Clapham tonight" }));
  advance(1000);
  await remountComposer();
  expect(document.body.textContent).toContain("Pub A");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.acceptedAnchor?.venueId).toBe("venue-a");
  expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
  await attemptRouteSave();
  advance(2000);
  await remountComposer();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.acceptedAnchor?.venueId).toBe("venue-a");
  await attemptRouteSave();
});

it.each(["missing", "malformed", "expired"] as const)("keeps an older route as an unverified preview when correlation is %s", async (condition) => {
  const advance = pinClock();
  await generateProofRoute();
  advance(1000);
  await editInput("#plan-title", "Our next night");
  if (condition === "expired") {
    advance(3_600_001);
  } else {
    for (const key of ["pubmaxx:plan-draft:v1", "pubmax:plan-draft:v2"]) {
      const stored = JSON.parse(sessionStorage.getItem(key)!);
      const draft = stored.draft ?? stored;
      if (condition === "missing") delete draft.routeReference;
      else draft.routeReference = { savedAt: "yesterday", operationKey: "proof-operation" };
      sessionStorage.setItem(key, JSON.stringify(stored));
    }
    advance(2000);
  }
  await remountComposer();
  expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
  expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
  await attemptRouteSave();
});
it.each([false, true])("cannot lock the older route when only a newer intake count survives, missing session: %s", async (missingSession) => {
  const advance = pinClock();
  const generated = generatedProofFixture(3);
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(String(input).includes("/api/plans/generate") ? generated : []), {status:200,headers:{"content-type":"application/json"}}));
  await generateFromDescription();
  await editInput("#plan-name", "Captain");
  blockStorageWrites("sessionStorage");
  rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]);
  await openTune();
  advance(1000);
  await editTuneControl("stops", "1");
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers).toMatchObject({stopCount:1,stopCountSource:"picker"});
  if (missingSession) {
    sessionStorage.removeItem("pubmaxx:plan-draft:v1");
    sessionStorage.removeItem("pubmax:plan-draft:v2");
  }
  advance(2000);
  await remountComposer();
  if (missingSession) await editInput("#plan-name", "Captain");
  if (!document.querySelector<HTMLInputElement>("#plan-time")?.value) await editInput("#plan-time", START);
  await act(async () => document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit());
  expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans")).toHaveLength(0);
  expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("Refresh the route");
});

it.each([false, true])("retains the newest intake choices while its older route becomes a preview, session blocked: %s", async (sessionBlocked) => {
  const advance = pinClock();
  await generateProofRoute(3);
  if (sessionBlocked) blockStorageWrites("sessionStorage");
  rejectRouteWrites([PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY]);
  await openTune();
  advance(1000);
  await editTuneControl("stops", "1");
  await editTuneControl("budget", "value");
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers).toMatchObject({stopCount:1,stopCountSource:"picker",budget:"value"});
  const savedAt = readPlanIntakeDraftWithMetadata(localStorage)?.savedAt;
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.routeReference).toBeNull();
  if (!sessionBlocked) expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeNull();
  advance(2000);
  await remountComposer();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("1");
  expect(document.querySelector<HTMLSelectElement>("#plan-context-budget")?.value).toBe("value");
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.savedAt).toBe(savedAt);
  await sortAgainFromTune();
  expect(reconciledGenerationContext()).toMatchObject({stopCount:1,budget:"value"});
});

it("retains fresh Ask revocation through session-only reload", async () => {
  const advance = pinClock();
  blockStorageWrites("localStorage");
  await generateProofRoute();
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBeNull();
  const query = "One pub in Clapham after work";
  sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({query}));
  advance(1000);
  await remountComposer();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.conciergeQuery).toBe(query);
  await act(async () => document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit());
  expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans")).toHaveLength(0);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeNull();
  for (const elapsed of [2000, 3000]) {
    advance(elapsed);
    await remountComposer();
    await editInput("#plan-title", "Our next night");
    await attemptRouteSave();
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeNull();
  }
});

it.each([false, true])("keeps a later First pint edit valid after Tune selected Late, reload: %s", async (reload) => {
  pinClock();
  await generateFromDescription();
  await openTune();
  await editTuneControl("time", "late_night");
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", {key:"Escape",bubbles:true})); });
  await settle();
  await editInput("#plan-time", "2026-11-03T21:30");
  expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).toBe("2026-11-03T21:30");
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers).toMatchObject({timeWindow:"evening",exactStartIso:"2026-11-03T21:30:00.000Z"});
  if (reload) await remountComposer();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-time")?.value).toBe("evening");
  await sortAgainFromTune();
  const post = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
  const request = JSON.parse(String(post[1]?.body));
  expect(request.intake.timeWindow.exactStartIso).toBe("2026-11-03T21:30:00.000Z");
  const parsed = parsePlanGenerationIntake(request.intake, new Date(T0));
  expect(parsed).toMatchObject({ok:true});
});

it.each([1, 5] as const)("does not promote UNKNOWN equal-date correlation for request count %s", async (requestedCount) => {
  const advance = pinClock();
  await generateProofRoute();
  const draft = readPlanDraftEnvelope(sessionStorage)!.draft;
  writePlanDraftEnvelope({
    ...draft, requestedStopCount: requestedCount, requestedStopCountSource: undefined, routeReference: undefined,
  }, "manual", sessionStorage, T0);
  localStorage.removeItem(PLAN_INTAKE_STORAGE_KEY);
  await remountComposer();
  expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe(String(requestedCount));
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await settle();
  await attemptRouteSave();
  advance(1000);
  const fresh = {
    ...generatedProofFixture(), grounded: true, operationKey: "fresh-accepted-operation",
    groundingProof: `${btoa(JSON.stringify({ v: 1, expiresAt: T0 + 7_200_000 }))}.fresh-test-signature`,
    inferredContext: { ...GENERATED.inferredContext, stopCount: requestedCount },
  };
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
    String(input).includes("/api/plans/generate") ? fresh : [],
  ), { status: 200, headers: { "content-type": "application/json" } }));
  await openTune();
  advance(1000);
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(requestedCount);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toEqual({
    savedAt: "2026-11-03T12:00:01.000Z", operationKey: "fresh-accepted-operation",
  });
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCountSource).toBeUndefined();
  if (requestedCount === 1) {
    expect(await saveRoute()).toMatchObject({ groundingProof: fresh.groundingProof, context: { stopCount: 1 } });
    return;
  }
  expect(document.querySelector("#plan-lock-hint")?.textContent).toContain("exactly 5 stops");
  await attemptRouteSave();
  const complete = {
    ...fresh, operationKey: "complete-accepted-operation",
    groundingProof: `${btoa(JSON.stringify({ v: 1, expiresAt: T0 + 7_200_000 }))}.complete-test-signature`,
    stops: [
      { venueId: "venue-a", venueName: "Pub A" }, { venueId: "venue-b", venueName: "Pub B" },
      { venueId: "venue-c", venueName: "Pub C" }, { venueId: "venue-d", venueName: "Pub D" },
      { venueId: "venue-e", venueName: "Pub E" },
    ],
  };
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
    String(input).includes("/api/plans/generate") ? complete : [],
  ), { status: 200, headers: { "content-type": "application/json" } }));
  await openTune();
  advance(2000);
  await sortAgainFromTune();
  expect(reconciledGenerationContext().stopCount).toBe(5);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
    requestedStopCount: 5,
    routeReference: { savedAt: "2026-11-03T12:00:02.000Z", operationKey: "complete-accepted-operation" },
  });
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCountSource).toBeUndefined();
  expect(await saveRoute()).toMatchObject({ groundingProof: complete.groundingProof, context: { stopCount: 5 } });
});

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
  { format: "v1", correlation: "missing" }, { format: "v1", correlation: "malformed" },
  { format: "v2", correlation: "missing" }, { format: "v2", correlation: "malformed" },
])("keeps a session-only $format preview unverified with $correlation correlation", async ({ format, correlation }) => {
  pinClock();
  blockStorageWrites("localStorage");
  await generateProofRoute();
  for (const key of ["pubmaxx:plan-draft:v1", "pubmax:plan-draft:v2"]) {
    const stored = JSON.parse(sessionStorage.getItem(key)!);
    const draft = stored.draft ?? stored;
    if (correlation === "missing") delete draft.routeReference;
    else draft.routeReference = { savedAt: "yesterday", operationKey: "proof-operation" };
    sessionStorage.setItem(key, JSON.stringify(stored));
  }
  if (format === "v1") sessionStorage.removeItem("pubmax:plan-draft:v2");
  blockStorageWrites("sessionStorage");
  for (let reload = 0; reload < 2; reload += 1) {
    await remountComposer();
    expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
    await attemptRouteSave();
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toBeUndefined();
  }
  const fresh = generatedProofFixture();
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
    String(input).includes("/api/plans/generate") ? fresh : [],
  ), { status: 200, headers: { "content-type": "application/json" } }));
  await act(async () => [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((button) => button.textContent === "Make a plan")!.click());
  await settle();
  expect(reconciledGenerationContext().stopCount).toBe(3);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCount).toBeUndefined();
  expect(await saveRoute()).toMatchObject({ groundingProof: fresh.groundingProof, context: { stopCount: 1 } });
});

async function chooseFiveStops(): Promise<void> {
  const picker = [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((button) => button.textContent?.trim() === "5")!;
  await act(async () => { picker.click(); });
  await settle();
  expect(picker.getAttribute("aria-pressed")).toBe("true");
}

function seedCompletedFiveStopIntake(): void {
  const draft = skipRemainingPlanIntake(createPlanIntakeDraft());
  expect(writePlanIntakeDraft({
    ...draft, answers: { ...draft.answers, stopCount: 5, stopCountSource: "picker" },
  }, localStorage, T0)).toBe(true);
}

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

function seedSplitSaveRequest(query: string, count: 1 | 3): void {
  const complete = skipRemainingPlanIntake(createPlanIntakeDraft());
  const intake = { ...complete, answers: { ...complete.answers, stopCount: count } };
  expect(writePlanIntakeDraft(intake, localStorage, T0, null, {})).toBe(true);
  expect(writePlanDraftEnvelope({
    title: "Night", creatorName: "Captain", startTime: START, conciergeQuery: query,
    stops: [], requestedStopCount: count, requestIntake: intake, routeReference: null, explicitNightContext: {},
  }, "manual", sessionStorage, T0)).toMatchObject({ v1: true, v2: true });
}

it("warns when a saved generation cannot be selected after the old V1 request survives", async () => {
  const advance = pinClock();
  const generated = generatedProofFixture();
  seedSplitSaveRequest("One pub in Clapham tonight", 1);
  const stale = sessionStorage.getItem(PLAN_DRAFT_KEY);
  rejectSessionRecordWrites([PLAN_DRAFT_KEY]);
  fetchMock.mockImplementation(async (input) => Response.json(String(input).includes("/api/plans/generate") ? generated : []));
  await mountComposer();

  advance(1000);
  await act(async () => { action("Make a plan").click(); });
  await settle();
  expect(document.querySelector(".planStop__name")?.textContent).toBe("Pub A");
  const reference = { savedAt: "2026-11-03T12:00:01.000Z", operationKey: generated.operationKey };
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.routeReference).toEqual(reference);
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.routeReference).toEqual(reference);
  expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({ groundingProof: generated.groundingProof });
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(stale);
  expect(document.body.textContent).toContain("Your route could not be saved");

  advance(2000);
  await remountComposer();
  expect(document.querySelector(".planStop__name")).toBeNull();
  expect(document.querySelector("[data-result]")).toBeNull();
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(stale);
});

it("warns when a saved group size is unavailable after a split Session reload", async () => {
  const advance = pinClock();
  seedSplitSaveRequest("", 3);
  const stale = sessionStorage.getItem(PLAN_DRAFT_KEY);
  rejectSessionRecordWrites([PLAN_DRAFT_KEY]);
  await mountComposer();

  advance(1000);
  await editTuneControl("people", "5");
  expect(document.querySelector<HTMLInputElement>("#plan-context-people")?.value).toBe("5");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
    explicitNightContext: { groupSize: 5 }, requestIntake: { answers: { groupSize: 5 } },
  });
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.groupSize).toBe(5);
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(stale);
  expect(document.body.textContent).toContain("Your plan details could not be saved");

  advance(2000);
  await remountComposer();
  await editInput("#plan-describe-first-query", "Quiet in Clapham tonight");
  await act(async () => { action("Plan it").click(); });
  await settle();
  expect(reconciledGenerationContext().groupSize).not.toBe(5);
});

it("does not report a save failure when an empty plan only saves its stop picker", async () => {
  pinClock();
  blockStorageWrites("sessionStorage");
  await mountComposer();
  await chooseFiveStops();
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers)
    .toMatchObject({ stopCount: 5, stopCountSource: "picker" });
  expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
  expect(document.body.textContent).not.toContain("could not be saved");
  await remountComposer();
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers)
    .toMatchObject({ stopCount: 5, stopCountSource: "picker" });
  expect(document.querySelector("[aria-pressed='true']")?.textContent).toBe("5");
  expect(document.body.textContent).not.toContain("could not be saved");
});

it("still reports an unsaved description when only the stop picker can persist", async () => {
  pinClock();
  await mountComposer();
  await chooseFiveStops();
  blockStorageWrites("sessionStorage");
  await editInput("#plan-describe-first-query", "Quiet in Clapham tonight");
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.stopCount).toBe(5);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.conciergeQuery).toBe("");
  expect(document.body.textContent).toContain("Your description could not be saved");
});

it.each([
  { selector: "#plan-title", value: "Our Friday" },
  { selector: "#plan-name", value: "Captain" },
])("still reports an unsaved $selector with saved intake and no stops", async ({ selector, value }) => {
  const advance = pinClock();
  seedCompletedFiveStopIntake();
  blockStorageWrites("sessionStorage");
  await mountComposer();
  advance(1000);
  await editInput(selector, value);
  expect(document.querySelector<HTMLInputElement>(selector)?.value).toBe(value);
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.draft.answers.stopCount).toBe(5);
  expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
  expect(document.body.textContent).toContain("Your plan details could not be saved");
  await remountComposer();
  expect(document.querySelector<HTMLInputElement>(selector)?.value).not.toBe(value);
});

it("reports an exact-time edit if an empty request cannot restore it", async () => {
  const advance = pinClock();
  seedCompletedFiveStopIntake();
  blockStorageWrites("sessionStorage");
  await mountComposer();
  advance(1000);
  const chosen = "2026-11-04T21:30";
  await editInput("#plan-time", chosen);
  expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).toBe(chosen);
  expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
  expect(document.body.textContent).toContain("Your plan details could not be saved");
  await remountComposer();
  expect(document.querySelector<HTMLInputElement>("#plan-time")?.value).not.toBe(chosen);
});

type SaveMatrixField = "count" | "description" | "time-preset" | "time-no-preset" | "title" | "name";
type SaveMatrixMode = "intake-only-empty" | "session-only-valid" | "neither-empty" | "neither-valid" | "both-valid";
const saveMatrixFields: SaveMatrixField[] = ["count", "description", "time-preset", "time-no-preset", "title", "name"];
const saveMatrixModes: SaveMatrixMode[] = ["intake-only-empty", "session-only-valid", "neither-empty", "neither-valid", "both-valid"];

function saveMatrixExpectedValue(field: SaveMatrixField): string {
  if (field === "count") return "5";
  if (field === "description") return "Quiet in Clapham tonight";
  if (field === "time-preset") return "2026-11-03T20:00";
  if (field === "time-no-preset") return "2026-11-04T21:30";
  return field === "title" ? "Our Friday" : "Captain";
}

function saveMatrixSelector(field: SaveMatrixField): string {
  if (field === "count") return "#plan-context-stops";
  if (field === "description") return "#plan-concierge-query";
  if (field === "time-preset" || field === "time-no-preset") return "#plan-time";
  return field === "title" ? "#plan-title" : "#plan-name";
}

function saveMatrixPublicReads(field: SaveMatrixField) {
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
  else if (field === "name") sessionValue = session?.draft.creatorName;
  else {
    intakeValue = intake?.draft.answers.exactStartIso?.slice(0,16);
    sessionValue = session?.draft.startTime;
  }
  return { intakeValue, sessionValue, intakeCarriesEdit: intakeValue === expected, sessionCarriesEdit: sessionValue === expected };
}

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

type AutomaticNameSource = "account-handle" | "account-full-name" | "account-name" | "remembered-host";
const automaticNameSources: AutomaticNameSource[] = ["account-handle", "account-full-name", "account-name", "remembered-host"];
function seedAutomaticName(source: AutomaticNameSource): void {
  if (source === "remembered-host") {
    rememberPlanHostName(localStorage, "Sam");
    return;
  }
  authSeedFixture.user = { id: "private-test-account", user_metadata: source === "account-full-name"
    ? { full_name: "Sam" } : source === "account-name" ? { name: "Sam" } : {} };
  authSeedFixture.handle = source === "account-handle" ? "Sam" : null;
}

it.each(automaticNameSources.flatMap((source) => [false, true].map((completed) => ({ source, completed }))))(
  "automatic name seed $source does not warn on an untouched visit, completed intake: $completed",
  async ({ source, completed }) => {
    pinClock();
    seedAutomaticName(source);
    if (completed) seedCompletedFiveStopIntake();
    await mountComposer();
    if (completed) expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Sam");
    expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
    expect.soft(document.body.textContent).not.toContain("could not be saved");
    await remountComposer();
    if (completed) expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Sam");
    expect(document.body.textContent).not.toContain("could not be saved");
  },
);

it.each(automaticNameSources)("a manually edited %s seed still warns when its new name cannot restore", async (source) => {
  const advance = pinClock();
  seedAutomaticName(source);
  seedCompletedFiveStopIntake();
  blockStorageWrites("sessionStorage");
  await mountComposer();
  expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Sam");
  advance(1000);
  await editInput("#plan-name", "Alex");
  expect(readPlanDraftEnvelope(sessionStorage)).toBeNull();
  expect(document.body.textContent).toContain("Your plan details could not be saved");
  await remountComposer();
  expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Sam");
});

it.each([false, true])("a remembered crew alone neither fills a host nor warns, completed intake: %s", async (completed) => {
  pinClock();
  rememberLastCrew(["Sam", "Alex"], "private-test-crew");
  if (completed) seedCompletedFiveStopIntake();
  await mountComposer();
  if (completed) {
    expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("");
    expect(document.querySelector("[data-testid='plan-usual-lot']")?.textContent).toContain("Sam, Alex");
  }
  expect(document.body.textContent).not.toContain("could not be saved");
  await remountComposer();
  if (completed) expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("");
  expect(document.body.textContent).not.toContain("could not be saved");
});

it("late identity resolution neither replaces a manual name nor hides its real save failure", async () => {
  pinClock();
  authSeedFixture.identityResolved = false;
  seedCompletedFiveStopIntake();
  blockStorageWrites("sessionStorage");
  await mountComposer();
  await editInput("#plan-name", "Alex");
  authSeedFixture.user = { id: "private-test-account", user_metadata: { full_name: "Sam" } };
  authSeedFixture.identityResolved = true;
  await act(async () => { root!.render(createElement(PlanComposer)); });
  await settle();
  expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Alex");
  expect(document.body.textContent).toContain("Your plan details could not be saved");
});
function rejectSessionRecordWrites(keys: string[]): void {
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
  await editInput("#plan-name", "Captain");
  await act(async () => { await vi.waitFor(() => expect(document.querySelectorAll(".planStop__name")).toHaveLength(5)); });
  const saved = readPlanDraftEnvelope(sessionStorage);
  expect(saved?.draft.requestedStopCount).toBe(5);
  if (lane === "v1-only") expect(saved).toMatchObject({ legacy: true, savedAt: null });
  expect(readPlanIntakeDraftWithMetadata(localStorage)).toBeNull();
  advance(1000);
  await remountComposer();
  expect(document.querySelectorAll(".planStop__name")).toHaveLength(5);
  expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Captain");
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

it("does not warn when unchanged restored records remain readable despite all blocked writes", async () => {
  const advance = pinClock();
  await generateProofRoute(3);
  const before = { session: readPlanDraftEnvelope(sessionStorage), intake: readPlanIntakeDraftWithMetadata(localStorage), route: localStorage.getItem(PLAN_ROUTE_DRAFT_KEY) };
  expect(before.session?.draft.routeReference).toBeDefined();
  expect(before.intake).not.toBeNull();
  blockStorageWrites("localStorage");
  blockStorageWrites("sessionStorage");
  for (let turn = 1; turn <= 2; turn += 1) {
    advance(turn * 1000);
    await remountComposer();
    expect(document.querySelectorAll(".planStop__name")).toHaveLength(3);
    expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Captain");
    expect(readPlanDraftEnvelope(sessionStorage)).toEqual(before.session);
    expect(readPlanIntakeDraftWithMetadata(localStorage)).toEqual(before.intake);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(before.route);
    expect.soft(document.body.textContent, "No edited value or route detail is lost").not.toContain("could not be saved");
  }
});

it.each(["title", "count"] as const)("still warns when a real %s edit cannot replace readable older records", async (field) => {
  const advance = pinClock();
  await generateProofRoute(3);
  blockStorageWrites("localStorage");
  blockStorageWrites("sessionStorage");
  advance(1000);
  if (field === "title") await editInput("#plan-title", "Our Friday");
  else {
    await openTune();
    await editTuneControl("stops", "5");
  }
  expect(document.body.textContent).toContain("could not be saved");
  await remountComposer();
  if (field === "title") expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).not.toBe("Our Friday");
  else {
    await openTune();
    expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).not.toBe("5");
  }
});

const cosmeticContextChoices = [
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

it.each(cosmeticContextChoices.flatMap((choice) => ["title", "name"].map((cosmetic) => ({ ...choice, cosmetic }))))(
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
    await editInput("#plan-name", "Captain");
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
    await editInput("#plan-name", "Captain");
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

it.each(["session", "intake"] as const)("does not inherit losing explicit choices when %s owns an empty map", async (winner) => {
  const advance = pinClock();
  await generateFromDescription("Clapham tonight");
  await openTune();
  advance(1000);
  await editTuneControl("zero-proof", "zero-proof");
  const session = readPlanDraftEnvelope(sessionStorage)!;
  const intake = readPlanIntakeDraftWithMetadata()!;
  advance(2000);
  if (winner === "session") {
    writePlanDraftEnvelope({ ...session.draft, explicitNightContext: {} }, "manual", sessionStorage, T0 + 2000);
    blockStorageWrites("localStorage");
  } else {
    writePlanIntakeDraft(intake.draft, localStorage, T0 + 2000, null, {});
    blockStorageWrites("sessionStorage");
  }
  for (let reload = 0; reload < 2; reload += 1) {
    await remountComposer();
    await openTune();
    expect(document.querySelector<HTMLSelectElement>("#plan-context-zero-proof")?.value).toBe("any");
  }
  await sortAgainFromTune();
  expect(reconciledGenerationContext()).toMatchObject({ zeroProof: false, drinkCategory: null });
});

it("keeps conflicting request maps UNKNOWN instead of borrowing route inputs", async () => {
  const advance = pinClock();
  await generateFromDescription("Clapham tonight");
  await openTune();
  advance(1000);
  await editTuneControl("zero-proof", "zero-proof");
  const legacy = JSON.parse(sessionStorage.getItem("pubmaxx:plan-draft:v1")!);
  legacy.explicitNightContext = {};
  sessionStorage.setItem("pubmaxx:plan-draft:v1", JSON.stringify(legacy));
  blockStorageWrites("sessionStorage");
  blockStorageWrites("localStorage");
  await remountComposer();
  await openTune();
  expect(document.querySelector<HTMLSelectElement>("#plan-context-zero-proof")?.value).toBe("any");
  expect(document.querySelector<HTMLButtonElement>(".planComposer__submit")?.getAttribute("aria-disabled")).toBe("true");
  await sortAgainFromTune();
  expect(reconciledGenerationContext()).toMatchObject({ zeroProof: false });
});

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

function seedCorrelatedLegacyWizardRequest(): string {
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

async function expectLegacyWizardGenerationInputs(): Promise<void> {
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

it.each(["title", "name"] as const)("preserves every legacy wizard input after a real cosmetic %s edit with local writes blocked", async (field) => {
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

it.each(["v1", "v2"].flatMap((format) => ["title", "name"].map((field) => ({ format, field }))))(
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

function seedReadableBlankHostRequest(): void {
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
  seedAutomaticName("account-full-name");
  authSeedFixture.identityResolved = true;
  await act(async () => { root!.render(createElement(PlanComposer)); });
  await settle();
  expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Sam");
  expect(interleavedBytes).not.toBeNull();
  expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(interleavedBytes);
  expect(readPlanIntakeDraftWithMetadata(local)).toMatchObject({
    savedAt: "2026-11-03T12:00:01.000Z", draft: { answers: { stopCount: 5 } },
  });
});

it.each(["account-full-name", "remembered-host"] as const)(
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
    expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("");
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
    expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Sam");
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

it.each(["account", "remembered"].flatMap((seed) => ["title", "description"].flatMap((field) => [false, true].map((sessionFails) => ({ seed, field, sessionFails })))))(
  "retains request save truth after $seed name adoption for $field, Session writes fail: $sessionFails",
  async ({ seed, field, sessionFails }) => {
    const advance = pinClock();
    authSeedFixture.identityResolved = false;
    seedReadableBlankHostRequest();
    if (seed === "account") authSeedFixture.user = { id: "private-test-account", user_metadata: { full_name: "Sam" } };
    else rememberPlanHostName(localStorage, "Sam");
    blockStorageWrites("localStorage");
    if (sessionFails) blockStorageWrites("sessionStorage");
    await mountComposer();
    expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("");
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
    expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Sam");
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

it.each(["account", "remembered"].flatMap((seed) => ["title", "description"].map((field) => ({ seed, field }))))(
  "clears a genuine save failure after a later persisted $field edit with $seed name adoption",
  async ({ seed, field }) => {
    const advance = pinClock();
    authSeedFixture.identityResolved = false;
    seedReadableBlankHostRequest();
    if (seed === "account") authSeedFixture.user = { id: "private-test-account", user_metadata: { full_name: "Sam" } };
    else rememberPlanHostName(localStorage, "Sam");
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
    expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Sam");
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

it.each(["account", "remembered"].flatMap((seed) => ["title", "description"].map((field) => ({ seed, field }))))(
  "keeps a saved $field edit readable after blocked automatic $seed name persistence",
  async ({ seed, field }) => {
    const advance = pinClock();
    authSeedFixture.identityResolved = false;
    seedReadableBlankHostRequest();
    if (seed === "account") authSeedFixture.user = { id: "private-test-account", user_metadata: { full_name: "Sam" } };
    else rememberPlanHostName(localStorage, "Sam");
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
    expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Sam");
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
    expect.soft(document.querySelector<HTMLInputElement>("#plan-name")?.value, "Accepting a new generation must preserve its request host").toBe("Captain");
    expect.soft(readPlanDraftEnvelope(sessionStorage)?.draft.requestIntake, "Reload must retain the actual inputs that own the accepted generation").toEqual(initial.draft.requestIntake);
    expect((await saveRoute()).groundingProof).toBe(replacement.groundingProof);
    await openTune();
    expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe(String(stopCount));
    advance(5000);
    await sortAgainFromTune();
    expect(reconciledGenerationContext().stopCount, "The real parser/reconciler must receive the same requested count after accepted-route recovery").toBe(stopCount);
  },
);

it.each(automaticNameSources.flatMap((source) => [false, true].map((blocked) => ({ source, blocked }))))(
  "reports an explicit return to automatic $source name when writes are blocked: $blocked",
  async ({ source, blocked }) => {
    const advance = pinClock();
    seedReadableBlankHostRequest();
    seedAutomaticName(source);
    await mountComposer();
    expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Sam");
    advance(1000);
    await editInput("#plan-name", "Bob");
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.creatorName).toBe("Bob");
    expect(document.body.textContent).not.toContain("could not be saved");
    if (blocked) {
      blockStorageWrites("localStorage");
      blockStorageWrites("sessionStorage");
    }
    advance(2000);
    await editInput("#plan-name", "Sam");
    expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Sam");
    const saved = readPlanDraftEnvelope(sessionStorage)!;
    expect(saved.draft.creatorName).toBe(blocked ? "Bob" : "Sam");
    expect.soft(document.body.textContent?.includes("could not be saved"), "An explicit name choice must warn exactly when readable records cannot restore it").toBe(blocked);
    advance(3000);
    await remountComposer();
    expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe(blocked ? "Bob" : "Sam");
    expect(document.body.textContent).not.toContain("could not be saved");
  },
);

const SOHO_REQUEST = "Quiet in Soho for 4 today at 19:00";
const REQUEST_FIELDS = "#plan-describe-first-query, #plan-concierge-query";

function action(label: string): HTMLButtonElement {
  const button = [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((candidate) => candidate.textContent?.trim() === label);
  expect(button, label).toBeDefined();
  return button!;
}

function expectRequestField(selector: string, value: string, generationLabel: string): void {
  expect(document.querySelectorAll(REQUEST_FIELDS)).toHaveLength(1);
  expect(document.querySelector<HTMLInputElement>(selector)?.value).toBe(value);
  expect([...document.querySelectorAll("button")].filter((button) =>
    ["Plan it", "Make a plan", "Plan it again", "Regenerate route"].includes(button.textContent?.trim() ?? ""),
  ).map((button) => button.textContent?.trim())).toEqual([generationLabel]);
  expect(document.querySelector("[data-result]")).toBeNull();
  expect(document.querySelector(".planComposer__routeStale")).toBeNull();
}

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
  expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Alex");
  expect(document.querySelector<HTMLInputElement>("#plan-concierge-query")?.value).toBe(SOHO_REQUEST);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.creatorName).toBe("");
});

const CLEAR_REQUEST = { title: "Night", creatorName: "", startTime: START, conciergeQuery: "", stops: [], routeReference: null };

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
  await editInput("#plan-name", "Captain");
  expect(await saveRoute()).toMatchObject({ groundingProof: generated.groundingProof });
});

async function saveCorrelatedRouteBeforeProofExpiry() {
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

function expectExpiredCorrelatedPreview() {
  expect(document.querySelector("[data-result='true']")).not.toBeNull();
  expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(["Pub A", "Pub B", "Pub C"]);
  expect([...document.querySelectorAll<HTMLAnchorElement>(".planStop__open")]
    .map((node) => new URL(node.href).searchParams.get("sel"))).toEqual(["venue-a", "venue-b", "venue-c"]);
  expect(document.querySelector("#plan-route-stale-title")?.textContent).toBe("This route needs a refresh");
  expect(document.body.textContent).toContain("Opening and travel checks are unavailable for this restored draft.");
  expect(lockButton().getAttribute("aria-disabled")).toBe("true");
}

function expectOriginalExpiredRouteRecords(fixture: Awaited<ReturnType<typeof saveCorrelatedRouteBeforeProofExpiry>>) {
  expect(readPlanRouteDraftEnvelope(localStorage)).toMatchObject({
    savedAt: fixture.savedAt, value: { operationKey: fixture.operationKey, groundingProof: null, routeStale: true },
  });
  expect(readPlanIntakeDraftWithMetadata(localStorage)?.routeReference)
    .toEqual({ savedAt: fixture.savedAt, operationKey: fixture.operationKey });
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(fixture.routeV1);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(fixture.routeV2);
  expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(fixture.intake);
}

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
    expectExpiredCorrelatedPreview();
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
    expectExpiredCorrelatedPreview();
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
    expectExpiredCorrelatedPreview();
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
  expect(document.querySelector("#plan-route-stale-title")).not.toBeNull();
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
  expectExpiredCorrelatedPreview();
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
  expectExpiredCorrelatedPreview();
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
  expectExpiredCorrelatedPreview();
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

async function seedLaterMapAcceptance(format: "v1" | "v2") {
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
    expect(document.querySelector("#plan-route-stale-title")?.textContent).toBe("This route needs a refresh");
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
  await editInput("#plan-name", "Captain");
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
    { selector: "#plan-name", key: "creatorName", value: "Our host", offset: 3000 },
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
      title: "Our later Map night", creatorName: "Our host", routeReference: null, provisionalStop: true,
      stops: [{ venueId: "venue-new", venueName: "New Pub" }],
    },
  });
  expect(released?.draft.acceptedAnchor).toBeUndefined();
  await remountComposer();
  expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
  expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Our later Map night");
  expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Our host");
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
    await editInput("#plan-name", "Our released host");
    expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
      savedAt: new Date(Date.now()).toISOString(),
      draft: { title: "Our released night", creatorName: "Our released host", provisionalStop: true },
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
    await editInput("#plan-name", "Unsaved host from the old form");
    expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Unsaved host from the old form");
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
  await editInput("#plan-name", "Our accepted host");
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: format === "v1" ? null : new Date(Date.now()).toISOString(),
    draft: {
      title: "Our accepted pub night", creatorName: "Our accepted host",
      provisionalStop: true, acceptedAnchor: { venueId: "venue-new" },
    },
  });
  expect(document.body.textContent).not.toContain("could not be saved");
  await remountComposer();
  expect(document.querySelector('[aria-label="Accepted plan context"]')?.textContent).toContain("New Pub");
  expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Our accepted host");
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
    { selector: "#plan-name", key: "creatorName", value: "Our V2-only host", offset: 3000 },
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
  await act(async () => action("Add another stop").click());
  await settle();
  expect(document.querySelector('button[aria-label="Remove stop 2"]')).not.toBeNull();
  expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(planV1);
  expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(planV2);
  await editInput("#plan-name", "Do not replace the foreign host after release");
  expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Do not replace the foreign host after release");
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
    await editInput("#plan-name", "Captain");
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
      await editInput("#plan-name", "Captain");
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
    const expectUnverifiedRoute = () => {
      expect([...document.querySelectorAll<HTMLAnchorElement>(".planStop__open")]
        .map((node) => new URL(node.href).searchParams.get("sel"))).toEqual(generated.stops.map(({ venueId }) => venueId));
      expect(document.querySelector("#plan-route-stale-title")?.textContent).toBe("This route needs a refresh");
      expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
      expect(document.body.textContent).toContain("Opening and travel checks are unavailable");
      expect(lockButton().getAttribute("aria-disabled")).toBe("true");
      expect(action("Regenerate route").disabled).toBe(false);
      expectStoredPreview();
    };
    await remountComposer();
    expectUnverifiedRoute();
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
    expectUnverifiedRoute();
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
  await editInput("#plan-name", "Captain");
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
  await editInput("#plan-name", "Our released route host");
  expect(readPlanDraftEnvelope(sessionStorage)).toMatchObject({
    savedAt: new Date(Date.now()).toISOString(),
    draft: { title: "Our released route night", creatorName: "Our released route host" },
  });
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.provisionalStop).toBeUndefined();
  expect(document.body.textContent).not.toContain("Your plan details could not be saved on this device");
  await remountComposer();
  expect(document.querySelector('[aria-label="Accepted plan context"]')).toBeNull();
  expect(document.querySelector<HTMLInputElement>("#plan-title")?.value).toBe("Our released route night");
  expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Our released route host");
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
  await editInput("#plan-name", "Do not replace newer records after Release");
  expect(records()).toEqual(newerRecords);
});

function acceptanceRecords() {
  return [
    sessionStorage.getItem(PLANNING_INTENT_STORAGE_KEY),
    sessionStorage.getItem(PLAN_DRAFT_KEY), sessionStorage.getItem(PLAN_DRAFT_V2_KEY),
    localStorage.getItem(PLAN_ROUTE_DRAFT_KEY), localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY),
    localStorage.getItem(PLAN_INTAKE_STORAGE_KEY),
  ];
}

it.each(
  (["v1", "v2"] as const).flatMap((format) =>
    (["Plan", "route", "intake", "intent"] as const).flatMap((record) =>
      (["response", "body"] as const).map((when) => ({ format, record, when })))),
)("protects $record during generation $when from an ownerless expired $format preview", async ({ format, record, when }) => {
  const { advance } = await seedLaterMapAcceptance(format);
  sessionStorage.clear();
  await remountComposer();
  expectExpiredCorrelatedPreview();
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

async function generateAcceptedRouteForLock() {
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
  await editInput("#plan-name", "Captain");
  expect(lockButton().getAttribute("aria-disabled")).toBeNull();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.provisionalStop).toBeUndefined();
  expect(acceptanceRecords().every((record) => record !== null)).toBe(true);
  fetchMock.mockClear();
  return { advance, generated };
}

function createdAcceptedPlan(generated: Pick<ReturnType<typeof generatedProofFixture>, "stops">) {
  return {
    created: true, grounded: true, memberToken: "test-host-capability",
    plan: { plan: { id: "accepted-lock-plan", status: "draft" }, stops: generated.stops },
  };
}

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
      await editInput("#plan-name", "Captain");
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
  expectExpiredCorrelatedPreview();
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
    expectExpiredCorrelatedPreview();
    expect(document.querySelector<HTMLInputElement>("#plan-name")?.value).toBe("Captain");
    await attemptRouteSave();
    expect(document.body.textContent).toContain("Refresh the route before locking it in. Your previous preview is still safe.");
    expectOriginalExpiredRouteRecords(fixture);
    expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(fixture.sessionV1);
    expect(sessionStorage.getItem(PLAN_DRAFT_V2_KEY)).toBe(fixture.sessionV2);
  }
});

it.each([
  { selector: "#plan-title", key: "title", value: "Our later night", refused: "both" },
  { selector: "#plan-name", key: "creatorName", value: "Our host", refused: "both" },
  { selector: "#plan-title", key: "title", value: "Our later night", refused: "none" },
  { selector: "#plan-name", key: "creatorName", value: "Our host", refused: "none" },
  { selector: "#plan-title", key: "title", value: "Our later night", refused: "v1" },
  { selector: "#plan-title", key: "title", value: "Our later night", refused: "v2" },
] as const)("preserves an expired route on a $key edit when Session refuses $refused", async ({ selector, key, value, refused }) => {
  const fixture = await saveCorrelatedRouteBeforeProofExpiry();
  fixture.advance(fixture.proofExpiresAt - T0 + 1);
  await remountComposer();
  expectExpiredCorrelatedPreview();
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
  expectExpiredCorrelatedPreview();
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
  expectExpiredCorrelatedPreview();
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
  expectExpiredCorrelatedPreview();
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
  expectExpiredCorrelatedPreview();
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
  expectExpiredCorrelatedPreview();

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
    expectExpiredCorrelatedPreview();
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
