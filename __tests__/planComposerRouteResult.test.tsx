// @vitest-environment jsdom

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const viewer = vi.hoisted(() => ({
  signedIn: true,
  user: { id: "11111111-1111-4111-8111-111111111111" },
}));

vi.mock("server-only", () => ({}));
vi.mock("@/components/plan/usePlanActionAccount", () => ({ usePlanActionAccount: () => () => true, usePlanActionRecovery: () => false }));

vi.mock("next/link", () => ({
  default: ({ href, children, className, target, rel, "data-plan-recovery": recovery }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { "data-plan-recovery"?: string }) =>
    createElement("a", { href, className, target, rel, "data-plan-recovery": recovery }, children),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/plan",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({
    back: () => undefined,
    forward: () => undefined,
    refresh: () => undefined,
    push: () => undefined,
    replace: () => undefined,
    prefetch: () => Promise.resolve(),
  }),
}));

vi.mock("@/lib/authClient", async (original) => ({ ...await original<typeof import("@/lib/authClient")>(), getAccessToken: async () => viewer.signedIn ? "fixture-token" : null }));
vi.mock("@/lib/abortableDelay", async (original) => (await import("./helpers/planComposerHarness")).composerDelayMock(await original<typeof import("@/lib/abortableDelay")>()));
vi.mock("@/lib/authedFetch", async (original) => (await import("./helpers/planComposerHarness")).composerAuthMocks(await original<typeof import("@/lib/authedFetch")>(), () => ({ signedIn: viewer.signedIn, identityResolved: true })));

vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({ user: viewer.signedIn ? viewer.user : null, handle: viewer.signedIn ? "captain" : null, session: null, loading: false, identityResolved: true }),
}));

vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({
    user: viewer.signedIn ? viewer.user : null,
    handle: viewer.signedIn ? "captain" : null,
    session: null,
    identityResolved: true,
    providerAuthState: viewer.signedIn ? "authenticated" : "signed-out",
    accountRevision: 1, getCurrentUserId: () => viewer.signedIn ? viewer.user.id : null,
  }),
}));

vi.mock("@/lib/useSavedNightProfile", () => ({
  useSavedNightProfile: () => ({ profile: null, status: "ready" }), readSavedNightProfile: async () => null,
}));

vi.mock("@/components/plan/PlanIntake", () => ({ default: () => null }));
vi.mock("@/components/plan/PlanCultureOpener", () => ({ default: () => null }));
vi.mock("@/components/wanted/WantedPlanChips", () => ({ default: () => null }));
vi.mock("@/components/plan/PlanRouteMiniMap", () => ({ default: () => null }));

vi.mock("@/lib/analytics", () => ({
  trackEvent: () => undefined,
  trackMeaningfulCoreAction: () => undefined,
  laneSourceFromSearch: () => null,
}));

import PlanComposer, { planComposerVenueIndexPath } from "@/components/plan/PlanComposer";
import { registerPlanComposerMapArrivalTests } from "./helpers/planComposerMapArrivalTest";
import { registerPlanComposerSwapTest } from "./helpers/planComposerSwapTest";
import { registerPlanComposerPriceEstimateTests } from "./helpers/planComposerPriceEstimateTest";
import { registerPlanComposerAreaMismatchTest } from "./helpers/planComposerAreaMismatchTest";
import { openPlanSuggestions, settlePlanComposer as settle } from "./helpers/planComposerHarness";
import { pressStartNewRequest, startNewRequest } from "./helpers/planRequestQuestion";
import { createPlanIntakeDraft, PLAN_INTAKE_STORAGE_KEY, readPlanIntakeDraft, resolveFutureLondonStartIso, skipRemainingPlanIntake, writePlanIntakeDraft } from "@/lib/planIntake";
import { readPlanningIntent, writePlanningIntent } from "@/lib/planningIntent";
import { readOnboardingAlternative, switchOnboardingPlan } from "@/lib/planOnboardingRecoveryStorage";
import { parsePlanGenerationRequest } from "@/lib/planGenerationRequest";
import { planPalRouteHandoffHref } from "@/lib/planOccasion";
import { reconcilePlanContext } from "@/lib/planGenerationContext";
import { parsePlanDraft, PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { writeAskPlanDraft } from "@/lib/conciergeAskClient";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { inferNightContext, type NightContext } from "@/lib/nightPlanning";
import { carryRouteToPlan } from "@/components/plan/MapRouteTransferButton";
import { transferGeneratedRouteToDraft, type MapGeneratedRouteResponse } from "@/lib/mapRouteTransfer";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY } from "@/lib/planRouteDraft";

function clientProof(label: string): string {
  return `${btoa(JSON.stringify({ v: 1, expiresAt: Date.now() + 86_400_000 }))}.${label}`;
}

let testProof: string;

const GENERATED = {
  routeRevision: 1,
  get groundingProof() { return testProof; },
  operationKey: "default-generation",
  stops: [
    { venueId: "venue-a", venueName: "Pub A", reason: "Close to the heart of the area." },
    { venueId: "venue-b", venueName: "Pub B", reason: "0.6 km from the area centre." },
  ],
  inferredContext: { ...inferNightContext("Quiet in Clapham for 4").context, nightArea: "clapham", daypart: "evening", groupSize: 4 } satisfies NightContext,
};

let root: Root | null = null;
let host: HTMLElement | null = null;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

beforeEach(() => {
  viewer.signedIn = true;
  testProof = clientProof("test");
  fetchMock = vi.fn<typeof fetch>(async (input) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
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
    await vi.waitFor(() => expect(document.querySelector(".planStops__placeholder")).toBeNull(), { timeout: 4000 });
  }
}

registerPlanComposerMapArrivalTests({ mountComposer, unmountComposer: async () => { await act(async () => root!.unmount()); root = null; host?.remove(); host = null; }, fetchMock: () => fetchMock });

describe("onboarding after a kept pub", () => {
  beforeEach(() => {
    writePlanningIntent({
      source: "near", cityId: "london", acceptedVenueId: "garden-shed",
      acceptedArea: { kind: "borough", name: "Merton" }, startsAt: null,
      displayEvidence: { kind: "directory", observedAt: null },
    });
    window.history.replaceState({}, "", "/plan?from=onboarding&query=Pubs+in+Soho%2C+maximum+%C2%A36+per+pint");
  });

  it("separates a first Pal handoff from the saved pub before consuming its draft", async () => {
    const query = "Pubs in Camden, maximum £5 per pint";
    writeAskPlanDraft({
      query, origin: "pal", stopIds: ["venue-a", "venue-b", "venue-c"],
      stopNames: ["Pub A", "Pub B", "Pub C"], createdAt: new Date().toISOString(),
    });
    const pending = sessionStorage.getItem(ASK_PLAN_DRAFT_STORAGE_KEY);
    window.history.replaceState({}, "", planPalRouteHandoffHref(query));
    await mountComposer();
    expect(document.querySelector('[aria-label="Choose a planning request"]')).not.toBeNull();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    await act(async () => {
      [...document.querySelectorAll("button")].find((button) => button.textContent === "Keep your existing plan")!.click();
    });
    await settle();
    expect(readPlanningIntent()?.acceptedVenueId).toBe("garden-shed");
    expect(sessionStorage.getItem(ASK_PLAN_DRAFT_STORAGE_KEY)).toBe(pending);
    await pressStartNewRequest();
    const call = fetchMock.mock.calls.find(([url, init]) => String(url).includes("/api/plans/generate") && init?.method === "POST");
    expect(call).toBeDefined();
    expect(JSON.parse(String(call![1]?.body)).anchor).toMatchObject({
      source: "pal", venueId: "venue-a", venueIds: ["venue-a", "venue-b", "venue-c"],
    });
    expect(readPlanningIntent()).toBeNull();
    expect(sessionStorage.getItem(ASK_PLAN_DRAFT_STORAGE_KEY)).toBeNull();
  });

  it("asks before combining the saved pub with the new area", async () => {
    const before = sessionStorage.getItem("pubmax:planning-intent:v1");
    await mountComposer();
    expect(document.body.textContent).toContain("Keep your existing plan");
    expect(document.body.textContent).toContain("Start the new request");
    expect(sessionStorage.getItem("pubmax:planning-intent:v1")).toBe(before);
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    await pressStartNewRequest();
    expect(document.querySelector<HTMLInputElement>("#plan-describe-first-query")?.value).toContain("Soho");
    expect(document.querySelector("[aria-label='Accepted plan context']")).toBeNull();
    expect(readPlanningIntent()).toBeNull();
    expect(document.body.textContent).toContain("Restore previous plan");
    await act(async () => {
      [...document.querySelectorAll("button")].find((button) => button.textContent === "Restore previous plan")!.click();
    });
    await settle();
    expect(sessionStorage.getItem("pubmax:planning-intent:v1")).toBe(before);
    expect(document.querySelector("[aria-label='Accepted plan context']")).not.toBeNull();
    expect(document.querySelector<HTMLInputElement>("#plan-concierge-query")?.value).not.toContain("Soho");
  });

  it("restores both requests, including a new access need, across switches and reloads", async () => {
    await mountComposer();
    await pressStartNewRequest();
    const field = document.querySelector<HTMLInputElement>("#plan-describe-first-query")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "Soho, step-free, maximum £6 per pint");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    await act(async () => {
      [...document.querySelectorAll("button")].find((button) => button.textContent === "Restore previous plan")!.click();
    });
    await settle();
    expect(readPlanningIntent()?.acceptedVenueId).toBe("garden-shed");
    await remountComposer();
    await pressStartNewRequest();
    expect(document.querySelector<HTMLInputElement>("#plan-describe-first-query")?.value).toBe("Soho, step-free, maximum £6 per pint");
    expect(readPlanningIntent()).toBeNull();
  });

  it("submits the new area without carrying the earlier accepted pub", async () => {
    await mountComposer();
    await pressStartNewRequest();
    await act(async () => {
      [...document.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Plan it")!.click();
    });
    await settle();
    const call = fetchMock.mock.calls.find(([url, init]) => String(url).includes("/api/plans/generate") && init?.method === "POST");
    expect(call).toBeDefined();
    const body = JSON.parse(String(call![1]?.body));
    expect(body.query).toContain("Soho");
    expect(body.query).toContain("maximum £6 per pint");
    expect(body.anchor).toBeUndefined();
  });

  it("keeps the old plan when saving the alternative is refused", async () => {
    const before = sessionStorage.getItem("pubmax:planning-intent:v1");
    await mountComposer();
    const store = blockStorageWrites("sessionStorage");
    await act(async () => {
      [...document.querySelectorAll("button")].find((button) => button.textContent === "Start the new request")!.click();
    });
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("could not switch plans");
    expect(store.getItem("pubmax:planning-intent:v1")).toBe(before);
  });

  it.each([
    { side: "new", from: "onboarding" }, { side: "old", from: "onboarding" },
    { side: "new", from: "pal" }, { side: "old", from: "pal" },
  ])("asks about a different $from request when the $side side is active", async ({ side, from }) => {
    await mountComposer();
    await pressStartNewRequest();
    if (side === "old") {
      await act(async () => {
        [...document.querySelectorAll("button")].find((button) => button.textContent === "Restore previous plan")!.click();
      });
      await settle();
    }
    if (from === "pal") writeAskPlanDraft({
      query: "Pubs in Camden, maximum £5 per pint", origin: "pal",
      stopIds: ["venue-a", "venue-b", "venue-c"], stopNames: ["Pub A", "Pub B", "Pub C"], createdAt: new Date().toISOString(),
    });
    const pendingPalDraft = sessionStorage.getItem(ASK_PLAN_DRAFT_STORAGE_KEY);
    window.history.replaceState({}, "", from === "pal"
      ? planPalRouteHandoffHref("Pubs in Camden, maximum £5 per pint")
      : "/plan?from=onboarding&query=Pubs+in+Camden%2C+maximum+%C2%A35+per+pint");
    await remountComposer();
    expect(document.querySelector('[aria-label="Choose a planning request"]')?.textContent).toContain("Camden");
    expect(document.body.textContent).toContain("Start the new request");
    await act(async () => {
      [...document.querySelectorAll("button")].find((button) => button.textContent === "Keep your existing plan")!.click();
    });
    await settle();
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === "POST")).toHaveLength(0);
    if (from === "pal") expect(sessionStorage.getItem(ASK_PLAN_DRAFT_STORAGE_KEY)).toBe(pendingPalDraft);
    if (side === "old") expect(readPlanningIntent()?.acceptedVenueId).toBe("garden-shed");
    await pressStartNewRequest();
    if (from === "pal") {
      const call = fetchMock.mock.calls.find(([url, init]) => String(url).includes("/api/plans/generate") && init?.method === "POST");
      expect(call).toBeDefined();
      const request = JSON.parse(String(call?.[1]?.body)) as { query: string; acceptedVenueId?: string; anchor?: { venueId: string; venueIds?: string[]; source: string } };
      expect(request.query).toContain("Camden");
      expect(request.query).toContain("£5 per pint");
      expect(request.anchor).toMatchObject({ source: "pal", venueId: "venue-a", venueIds: ["venue-a", "venue-b", "venue-c"] });
      expect(sessionStorage.getItem(ASK_PLAN_DRAFT_STORAGE_KEY)).toBeNull();
    } else {
      expect(document.querySelector<HTMLInputElement>("#plan-describe-first-query")?.value).toContain("Camden");
      expect(document.querySelector<HTMLInputElement>("#plan-describe-first-query")?.value).toContain("£5 per pint");
    }
    expect(readOnboardingAlternative(sessionStorage, viewer.user.id)?.archived).toHaveLength(1);
    expect(document.body.textContent).toContain("Restore earlier plan 1");
    await act(async () => {
      [...document.querySelectorAll("button")].find((button) => button.textContent === "Restore previous plan")!.click();
    });
    await settle();
    if (side === "old") expect(readPlanningIntent()?.acceptedVenueId).toBe("garden-shed");
    else expect(document.querySelector<HTMLInputElement>("#plan-describe-first-query")?.value).toContain("Soho");
    await act(async () => {
      [...document.querySelectorAll("button")].find((button) => button.textContent === "Restore earlier plan 1")!.click();
    });
    await settle();
    if (side === "new") {
      expect(readPlanningIntent()?.acceptedVenueId).toBe("garden-shed");
      const description = document.querySelector<HTMLInputElement>("#plan-describe-first-query, #plan-concierge-query");
      expect(description).not.toBeNull();
      expect(description!.value).not.toContain("Camden");
      await remountComposer();
      expect(readPlanningIntent()?.acceptedVenueId).toBe("garden-shed");
      const reloaded = document.querySelector<HTMLInputElement>("#plan-describe-first-query, #plan-concierge-query");
      expect(reloaded).not.toBeNull();
      expect(reloaded!.value).not.toContain("Camden");
    } else expect(document.querySelector<HTMLInputElement>("#plan-describe-first-query")?.value).toContain("Soho");
  });

  it("opens the current plan after a conflicting interrupted switch without changing either saved candidate", async () => {
    const racing = {
      get length() { return localStorage.length; },
      key: (index: number) => localStorage.key(index),
      getItem: (key: string) => localStorage.getItem(key),
      setItem: (key: string, value: string) => localStorage.setItem(key, value),
      removeItem: (key: string) => { localStorage.setItem(key, "other tab change"); throw new Error("conflict"); },
      clear: () => localStorage.clear(),
    } satisfies Storage;
    expect(switchOnboardingPlan(sessionStorage, racing, viewer.user.id)).toBe(false);
    const before = readOnboardingAlternative(sessionStorage, viewer.user.id);
    expect(before?.phase).toBe("pending");
    const shared = localStorage.getItem(PLAN_INTAKE_STORAGE_KEY);
    await mountComposer();
    const exit = [...document.querySelectorAll("button")].find((button) => button.textContent === "Open current plan");
    expect(exit).toBeDefined();
    await act(async () => { exit!.click(); });
    await settle();
    expect(document.querySelector("#plan-composer")).not.toBeNull();
    expect(readOnboardingAlternative(sessionStorage, viewer.user.id)).toMatchObject({ phase: "deferred", other: before?.other, target: before?.phase === "pending" ? before.target : null });
    expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(shared);
    await remountComposer();
    expect(document.querySelector("#plan-composer")).not.toBeNull();
    expect(document.querySelector("#plan-composer")?.parentElement?.hasAttribute("inert")).toBe(true);
    expect(readOnboardingAlternative(sessionStorage, viewer.user.id)).toMatchObject({ phase: "deferred", other: before?.other, target: before?.phase === "pending" ? before.target : null });
    expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(shared);
    await act(async () => {
      [...document.querySelectorAll("button")].find((button) => button.textContent === "Review both plans")!.click();
    });
    await settle();
    expect(readOnboardingAlternative(sessionStorage, viewer.user.id)).toMatchObject({ phase: "pending", other: before?.other, target: before?.phase === "pending" ? before.target : null });
  });
});

describe("route failure recovery", () => {
  it.each([["web", "_blank"], ["ios", null], ["android", null]] as const)("offers the map without losing the request on %s", async (platform, target) => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => platform !== "web", getPlatform: () => platform });
    fetchMock.mockImplementation(async (input) => String(input).includes("/api/plans/generate")
      ? Response.json({ error: { message: "We could not verify a 3-stop route in Soho with the information available." } }, { status: 422 })
      : Response.json([]));
    await mountComposer();
    const field = document.querySelector<HTMLInputElement>("#plan-describe-first-query")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "3 pubs in Soho, step-free, under £20 each");
      field.dispatchEvent(new Event("input", { bubbles: true }));
      [...document.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Plan it")!.click();
    });
    await settle();
    const map = document.querySelector<HTMLAnchorElement>('a[data-plan-recovery="map"]');
    expect([map?.getAttribute("href"), map?.getAttribute("target")]).toEqual(["/map", target]);
    expect(document.body.textContent).toContain("could not verify");
    expect(JSON.stringify(sessionStorage)).toContain("step-free");
  });
});

async function remountComposer(): Promise<void> {
  const current = root!;
  await act(async () => { current.unmount(); });
  root = null;
  host?.remove();
  host = null;
  await mountComposer();
}

async function sortIt(query: string): Promise<void> {
  const field = document.querySelector<HTMLInputElement>("#plan-describe-first-query")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, query);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    [...document.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Plan it")!.click();
    await Promise.resolve();
  });
  await settle();
  await vi.waitFor(() => {
    if (!document.querySelector(".planStop")) throw new Error("the stop cards have not mounted");
  }, { timeout: 4000 });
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

const ROUTE_DETAILS_SAVE_FAILURE = "Your stops were saved, but your route details, checks and starting pub could not be saved. Keep this page open to keep them.";
const CLIENT_FRESH_PROOF_PAYLOAD = btoa(JSON.stringify({ v: 2, expiresAt: Date.UTC(2100, 0, 1) }));

function seedCountRecovery(requestedStopCount?: 6): void {
  const intake = skipRemainingPlanIntake(createPlanIntakeDraft());
  writePlanIntakeDraft({ ...intake, answers: { ...intake.answers, stopCount: requestedStopCount } });
  sessionStorage.setItem(PLAN_DRAFT_KEY, JSON.stringify({
    title: "Night", creatorName: "", startTime: "", conciergeQuery: "Clapham tonight", requestedStopCount,
    stops: GENERATED.stops.map((stop, index) => ({ key: index + 1, venueId: stop.venueId, venueName: stop.venueName })),
  }));
  localStorage.setItem("pubmaxx:plan-route-draft:v1", JSON.stringify({
    stops: GENERATED.stops,
    nightContext: { nightArea: "clapham", daypart: "evening", partyType: "friends", budget: "standard", stopCount: 6 },
    groundingProof: "test-proof", routeStale: true,
  }));
}

function expectTuneDescriptionAndCount(query: string, requestedStopCount: number | undefined): void {
  expect(document.querySelector<HTMLInputElement>("#plan-concierge-query")?.value).toBe(query);
  expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe(String(requestedStopCount ?? 3));
}

async function typeTuneQuery(query: string): Promise<void> {
  const field = document.querySelector<HTMLInputElement>("#plan-concierge-query")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, query);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function handoffRoute(samePubs: boolean): MapGeneratedRouteResponse {
  const payload = btoa(JSON.stringify({ v: 1, expiresAt: Date.now() + 3_600_000 }));
  return {
    ...GENERATED,
    stops: samePubs ? GENERATED.stops : [
      { venueId: "handoff-a", venueName: "Handoff A" },
      { venueId: "handoff-b", venueName: "Handoff B" },
    ],
    inferredContext: { ...GENERATED.inferredContext, stopCount: 2, budgetLimitPence: null, transportConstraints: [] },
    groundingProof: `${payload}.test-only-signature`, operationKey: "handoff-operation",
    outcome: "route", anchorVenueId: samePubs ? "venue-a" : "handoff-a", anchorSource: "near",
  };
}

function seedOlderSession(requestedStopCount?: 6): void {
  seedCountRecovery(requestedStopCount);
  const savedAt = Date.now() - 2000;
  const plan = parsePlanDraft(sessionStorage.getItem(PLAN_DRAFT_KEY))!;
  const draft = { ...plan, conciergeQuery: requestedStopCount ? "Six pubs in Soho tonight" : plan.conciergeQuery };
  expect(writePlanDraftEnvelope(draft, "manual", sessionStorage, savedAt).v2).toBe(true);
  const intake = readPlanIntakeDraft()!;
  expect(writePlanIntakeDraft(intake, localStorage, savedAt)).toBe(true);
}

function expectDisplayedRoute(names: string[], ids: string[]): void {
  expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(names);
  expect([...document.querySelectorAll<HTMLAnchorElement>(".planStop__open")]
    .map((node) => new URL(node.href).searchParams.get("sel"))).toEqual(ids);
}

async function ensureRouteStartTime(): Promise<void> {
  await act(async () => {
    const time = document.querySelector<HTMLInputElement>("#plan-time")!;
    if (!time.value) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(time, new Date(Date.now() + 86_400_000).toISOString().slice(0, 16));
      time.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
}

// Submit hashes the payload for its idempotency key before it posts. That hash
// ends on the thread pool, after act() has flushed, so wait for the post itself.
async function submitAndReadCreation(): Promise<Parameters<typeof fetch>> {
  await act(async () => document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit());
  return vi.waitFor(() => {
    const creation = fetchMock.mock.calls.find(([input]) => String(input) === "/api/plans");
    if (!creation) throw new Error("the plan has not been posted");
    return creation;
  });
}

async function submitRecoveredRoute(): Promise<Record<string, unknown>> {
  await ensureRouteStartTime();
  const creation = await submitAndReadCreation();
  return JSON.parse(String(creation[1]?.body));
}

describe("the Plan result", () => {
  it.each([
    { age: "equal", sameIds: true, sameAnchor: true, preview: true, held: null },
    { age: "equal", sameIds: true, sameAnchor: false, preview: true, held: null },
    { age: "equal", sameIds: false, sameAnchor: false, preview: true, held: null },
    { age: "undated", sameIds: true, sameAnchor: true, preview: true, held: null },
    { age: "undated", sameIds: false, sameAnchor: false, preview: true, held: null },
    { age: "older", sameIds: true, sameAnchor: false, preview: false, held: "venue-a" },
    { age: "older", sameIds: false, sameAnchor: false, preview: false, held: "venue-a" },
    { age: "newer", sameIds: true, sameAnchor: false, preview: true, held: "venue-a" },
    { age: "newer", sameIds: false, sameAnchor: false, preview: true, held: "session-a" },
    { age: "newer", sameIds: false, sameAnchor: false, preview: true, held: "session-a", localConflict: true },
  ])("keeps recovery coherent for $age session, same IDs $sameIds, same anchor $sameAnchor", async ({ age, sameIds, sameAnchor, preview, held, ...options }) => {
    const savedAt = Date.now() - 2000;
    const response = handoffRoute(true);
    expect(transferGeneratedRouteToDraft(response, localStorage, "map-generated", savedAt)).toBe(true);
    if ("localConflict" in options) {
      const previousV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)!;
      expect(transferGeneratedRouteToDraft({ ...response, operationKey: "conflicting-operation", anchorSource: "map-search" }, localStorage, "map-generated", savedAt)).toBe(true);
      localStorage.setItem(PLAN_ROUTE_DRAFT_V2_KEY, previousV2);
    }
    const stops = sameIds ? [
      { key: 1, venueId: "venue-a", venueName: "Pub A" }, { key: 2, venueId: "venue-b", venueName: "Pub B" },
    ] : [
      { key: 1, venueId: "session-a", venueName: "Session A" }, { key: 2, venueId: "session-b", venueName: "Session B" },
    ];
    const sessionTime = savedAt + (age === "older" ? -1000 : age === "newer" ? 1000 : 0);
    expect(writePlanDraftEnvelope({
      title: "Night", creatorName: "Captain", startTime: new Date(Date.now() + 86_400_000).toISOString().slice(0, 16),
      conciergeQuery: "Clapham tonight", stops,
      acceptedAnchor: {
        venueId: stops[0]!.venueId, source: sameAnchor ? "near" : "map-search", cityId: "london",
        acceptedArea: { kind: "night-patch", id: "clapham" }, startsAt: null,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    }, "planning-intent", sessionStorage, sessionTime).v2).toBe(true);
    writePlanIntakeDraft(skipRemainingPlanIntake(createPlanIntakeDraft()), localStorage, sessionTime);
    if (age === "undated") {
      sessionStorage.removeItem(PLAN_DRAFT_V2_KEY);
      localStorage.removeItem(PLAN_ROUTE_DRAFT_V2_KEY);
      const raw = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
      delete raw.savedAt;
      localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify(raw));
    }
    const originalRoute = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
    const originalRouteV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
    await mountComposer();
    const sessionSelected = age === "newer";
    expectDisplayedRoute(sessionSelected && !sameIds ? ["Session A", "Session B"] : ["Pub A", "Pub B"],
      sessionSelected && !sameIds ? ["session-a", "session-b"] : ["venue-a", "venue-b"]);
    expect(Boolean(document.querySelector('[aria-label="Accepted plan context"]'))).toBe(held !== null);
    if (age === "undated" || !preview) {
      expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalRoute);
      expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(originalRouteV2);
    } else {
      expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
        nightContext: null, routeNight: null, routeRevision: null, routeStale: true,
        groundingProof: null, createOperationKey: null, planAnchor: null,
      });
    }
    if (!preview) {
      expect(JSON.parse(originalRoute!)).toMatchObject({
        nightContext: { nightArea: "clapham", daypart: "evening", transportConstraints: [] },
        groundingProof: response.groundingProof, createOperationKey: "handoff-operation", routeStale: false,
        anchorVenueId: "venue-a", anchorSource: "near", outcome: "route",
      });
    }
    if (sessionSelected) {
      await remountComposer();
      expectDisplayedRoute(sameIds ? ["Pub A", "Pub B"] : ["Session A", "Session B"],
        sameIds ? ["venue-a", "venue-b"] : ["session-a", "session-b"]);
      expect(document.querySelector('[aria-label="Accepted plan context"]')).not.toBeNull();
    }
    await ensureRouteStartTime();
    if (preview) {
      await act(async () => document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit());
      expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans")).toHaveLength(0);
    } else {
      const saved = await submitRecoveredRoute();
      expect(saved.context).toMatchObject({ nightArea: "clapham", daypart: "evening", transportConstraints: [] });
      expect(saved.groundingProof).toBe(response.groundingProof);
      expect(saved.anchor).toEqual({ venueId: "venue-a", source: "near", outcome: "route" });
    }
    await openTune();
    await typeTuneQuery("Clapham tonight");
    await sortAgainFromTune();
    const generation = fetchMock.mock.calls.find(([input]) => String(input).includes("/api/plans/generate"))!;
    const sent = JSON.parse(String(generation[1]?.body));
    expect(sent.anchor?.venueId ?? null).toBe(held);
    expect(sent.context.transportConstraints ?? []).toEqual([]);
    expect(sent.context.stopCount).toBeUndefined();
    expect(sent.intake.stopCount).toBeUndefined();
  });

  it.each(["URL", "Ask"])("preserves a current %s request over conflicting saved acceptance", async (source) => {
    seedOlderSession(6);
    const savedAt = Date.now() - 1000;
    const session = parsePlanDraft(sessionStorage.getItem(PLAN_DRAFT_KEY))!;
    expect(writePlanDraftEnvelope({
      ...session,
      acceptedAnchor: {
        venueId: "venue-a", source: "map-search", cityId: "london",
        acceptedArea: { kind: "night-patch", id: "soho" }, startsAt: null,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    }, "planning-intent", sessionStorage, savedAt).v2).toBe(true);
    expect(transferGeneratedRouteToDraft(handoffRoute(true), localStorage, "map-generated", savedAt)).toBe(true);
    const query = "One pub in Clapham tonight";
    fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
      String(input).includes("/api/plans/generate") ? {
        ...GENERATED, stops: [GENERATED.stops[0]], groundingProof: "current-query-proof",
        inferredContext: { ...GENERATED.inferredContext, stopCount: 1, transportConstraints: [] },
      } : [],
    ), { status: 200, headers: { "content-type": "application/json" } }));
    if (source === "URL") window.history.replaceState({}, "", `/plan?query=${encodeURIComponent(query)}`);
    else writeAskPlanDraft({ query, stopIds: [], stopNames: [], createdAt: new Date().toISOString() });
    await mountComposer();
    if (source === "URL") await startNewRequest();
    if (source === "Ask") {
      await openTune();
      await sortAgainFromTune();
    }
    const generation = fetchMock.mock.calls.find(([input]) => String(input).includes("/api/plans/generate"))!;
    expect(generation).toBeDefined();
    const sent = JSON.parse(String(generation[1]?.body));
    expect(sent.query).toBe(query);
    expect(sent.context.stopCount).toBe(1);
    expect(sent.intake.stopCount).toBe(1);
    expect(sent.anchor).toBeUndefined();
    expect(readPlanDraftEnvelope(sessionStorage)?.draft.requestedStopCount).toBe(1);
    await ensureRouteStartTime();
    await openTune();
    await sortAgainFromTune();
    const saved = await submitRecoveredRoute();
    expect(saved.context).toMatchObject({ nightArea: "clapham", stopCount: 1, transportConstraints: [] });
    expect(saved.stops).toEqual([{ venueId: "venue-a", venueName: "Pub A" }]);
    expect(saved.groundingProof).toBe("current-query-proof");
    expect(saved.anchor).toBeUndefined();
    expect(saved.status).toBeUndefined();
    expect(saved.routeReadyAt).toBeUndefined();
  });

  describe.each(["Map", "import"])("the %s route handoff", (source) => {
    it.each([false, true])("keeps the new route ahead of an older session (same pubs: %s)", async (samePubs) => {
      seedOlderSession(6);
      const response = handoffRoute(samePubs);
      if (source === "Map") carryRouteToPlan(response);
      else expect(transferGeneratedRouteToDraft(response, localStorage)).toBe(true);
      const originalV1 = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!;
      const originalV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)!;
      expect(JSON.parse(originalV1).savedAt).toBe(JSON.parse(originalV2).savedAt);
      expect(JSON.parse(originalV2).savedAt).toBeDefined();
      await mountComposer();
      const names = samePubs ? ["Pub A", "Pub B"] : ["Handoff A", "Handoff B"];
      const ids = samePubs ? ["venue-a", "venue-b"] : ["handoff-a", "handoff-b"];
      expectDisplayedRoute(names, ids);
      expect(fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate"))).toHaveLength(0);
      expect(parsePlanDraft(sessionStorage.getItem(PLAN_DRAFT_KEY))?.requestedStopCount).toBeUndefined();
      expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalV1);
      expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(originalV2);
      expect(JSON.parse(originalV1)).toMatchObject({
        nightContext: { nightArea: "clapham", daypart: "evening", stopCount: 2, transportConstraints: [] },
        groundingProof: response.groundingProof, createOperationKey: "handoff-operation", routeStale: false,
        anchorVenueId: ids[0], anchorSource: "near", outcome: "route",
      });
      await remountComposer();
      expectDisplayedRoute(names, ids);
      expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(originalV1);
      expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(originalV2);
      const saved = await submitRecoveredRoute();
      expect(saved.stops).toEqual(ids.map((venueId, index) => ({ venueId, venueName: names[index] })));
      expect(saved.context).toMatchObject({ nightArea: "clapham", daypart: "evening", stopCount: 2, transportConstraints: [] });
      expect(saved.groundingProof).toBe(response.groundingProof);
      expect(saved.anchor).toEqual({ venueId: ids[0], source: "near", outcome: "route" });
      expect(saved.status).toBeUndefined();
      expect(saved.routeReadyAt).toBeUndefined();
    });
  });

  it.each(["Map", "import"])("retains an unfinished %s edit ahead of its complete V2 copy", async (source) => {
    let now = Date.parse("2026-11-03T12:00:00.000Z");
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
    onTestFinished(() => clock.mockRestore());
    seedOlderSession();
    const response = handoffRoute(true);
    if (source === "Map") carryRouteToPlan(response);
    else expect(transferGeneratedRouteToDraft(response, localStorage)).toBe(true);
    const oldV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
    const session = blockStorageWrites("sessionStorage");
    const oldSession = session.getItem(PLAN_DRAFT_V2_KEY);
    await mountComposer();
    now += 1000;
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent === "Add more pubs")?.click(); });
    await act(async () => {
      [...document.querySelectorAll<HTMLButtonElement>("button")]
        .find((button) => button.textContent === "Add another stop")!.click();
    });
    expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
      savedAt: "2026-11-03T12:00:01.000Z",
      stops: [{ venueId: "venue-a" }, { venueId: "venue-b" }, { venueId: "", venueName: "" }],
    });
    expect(readPlanIntakeDraft()?.answers.stopCount).toBe(3);
    now += 1000;
    await remountComposer();
    expectDisplayedRoute(["Pub A", "Pub B"], ["venue-a", "venue-b"]);
    expect(document.querySelector('input[aria-label="Find a pub for stop 3"]')).not.toBeNull();
    const preview = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
    expect(preview).toMatchObject({
      savedAt: "2026-11-03T12:00:01.000Z", routeStale: true,
      nightContext: null, routeNight: null, routeRevision: null,
      groundingProof: null, createOperationKey: null, planAnchor: null,
    });
    expect(preview.stops).toEqual([
      { key: 1, venueId: "venue-a", venueName: "Pub A", alternatives: [] },
      { key: 2, venueId: "venue-b", venueName: "Pub B", alternatives: [] },
      { key: 3, venueId: "", venueName: "", alternatives: [] },
    ]);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(oldV2);
    expect(session.getItem(PLAN_DRAFT_V2_KEY)).toBe(oldSession);
    expect(readPlanIntakeDraft()?.answers.stopCount).toBe(3);
    now += 1000;
    await remountComposer();
    expect(document.querySelector('input[aria-label="Find a pub for stop 3"]')).not.toBeNull();
    expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toEqual(preview);
    expect(readPlanIntakeDraft()?.answers.stopCount).toBe(3);
    await ensureRouteStartTime();
    await act(async () => document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit());
    expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans")).toHaveLength(0);
    await openTune();
    expect(document.querySelector<HTMLSelectElement>("#plan-context-stops")?.value).toBe("3");
    await typeTuneQuery("Three pubs in Clapham tonight");
    expect(document.querySelector<HTMLInputElement>("#plan-concierge-query")?.value).toBe("Three pubs in Clapham tonight");
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate"))).toHaveLength(0);
    fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(String(input).includes("/api/plans/generate") ? {
      ...GENERATED, groundingProof: "replacement-proof", operationKey: "replacement-operation",
      stops: [...GENERATED.stops, { venueId: "venue-c", venueName: "Pub C" }],
    } : []), { status: 200, headers: { "content-type": "application/json" } }));
    await sortAgainFromTune();
    const generation = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).at(-1)!;
    expect(JSON.parse(String(generation[1]?.body))).toMatchObject({ context: { stopCount: 3 } });
    expect(JSON.parse(String(generation[1]?.body)).intake.stopCount).toBeUndefined();
    expect(JSON.parse(String(generation[1]?.body)).anchor).toBeUndefined();
    const saved = await submitRecoveredRoute();
    expect(saved.groundingProof).toBe("replacement-proof");
    expect(saved.anchor).toBeUndefined();
    expect(saved.stops).toEqual([
      { venueId: "venue-a", venueName: "Pub A" }, { venueId: "venue-b", venueName: "Pub B" },
      { venueId: "venue-c", venueName: "Pub C" },
    ]);
  });

  it("restores equal-time conflicting route records as an unverified preview", async () => {
    seedOlderSession(6);
    const savedAt = Date.now() - 1000;
    const response = handoffRoute(true);
    expect(transferGeneratedRouteToDraft(response, localStorage, "map-generated", savedAt)).toBe(true);
    const oldV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)!;
    expect(transferGeneratedRouteToDraft({
      ...response, operationKey: "replacement-operation", anchorSource: "map-search",
    }, localStorage, "map-generated", savedAt)).toBe(true);
    localStorage.setItem(PLAN_ROUTE_DRAFT_V2_KEY, oldV2);
    const oldV1 = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
    await mountComposer();
    expectDisplayedRoute(["Pub A", "Pub B"], ["venue-a", "venue-b"]);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(oldV1);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(oldV2);
    await openTune();
    expectTuneDescriptionAndCount("", undefined);
    await remountComposer();
    expectDisplayedRoute(["Pub A", "Pub B"], ["venue-a", "venue-b"]);
    await ensureRouteStartTime();
    expect(document.querySelector("#plan-lock-hint")?.textContent).toBe("Refresh the route before locking it in.");
    await act(async () => document.querySelector<HTMLFormElement>("#plan-composer")!.requestSubmit());
    expect(fetchMock.mock.calls.filter(([input]) => String(input) === "/api/plans")).toHaveLength(0);
  });

  it.each([
    { age: "undated", samePubs: false }, { age: "undated", samePubs: true },
    { age: "equal", samePubs: false }, { age: "equal", samePubs: true },
  ])("excludes companion acceptance across $age conflicts (same pubs: $samePubs)", async ({ age, samePubs }) => {
    seedOlderSession();
    const savedAt = Date.now() - 1000;
    expect(writePlanningIntent({
      source: "near", cityId: "london", acceptedVenueId: "venue-a",
      acceptedArea: { kind: "night-patch", id: "soho" }, startsAt: null,
      displayEvidence: { kind: "directory", observedAt: null },
    })).not.toBeNull();
    const session = parsePlanDraft(sessionStorage.getItem(PLAN_DRAFT_KEY))!;
    expect(writePlanDraftEnvelope({
      ...session,
      acceptedAnchor: {
        venueId: "venue-a", source: "near", cityId: "london",
        acceptedArea: { kind: "night-patch", id: "soho" }, startsAt: null,
        expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      },
    }, "planning-intent", sessionStorage, savedAt).v2).toBe(true);
    expect(transferGeneratedRouteToDraft(handoffRoute(true), localStorage, "map-generated", savedAt)).toBe(true);
    const oldV2 = localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)!;
    expect(transferGeneratedRouteToDraft({
      ...handoffRoute(samePubs), operationKey: "replacement-operation", anchorSource: "map-search",
    }, localStorage, "map-generated", savedAt)).toBe(true);
    localStorage.setItem(PLAN_ROUTE_DRAFT_V2_KEY, oldV2);
    if (age === "undated") {
      const route = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
      delete route.savedAt;
      localStorage.setItem(PLAN_ROUTE_DRAFT_KEY, JSON.stringify(route));
    }
    const oldV1 = localStorage.getItem(PLAN_ROUTE_DRAFT_KEY);
    const oldSession = sessionStorage.getItem(PLAN_DRAFT_KEY);
    await mountComposer();
    expectDisplayedRoute(samePubs ? ["Pub A", "Pub B"] : ["Handoff A", "Handoff B"],
      samePubs ? ["venue-a", "venue-b"] : ["handoff-a", "handoff-b"]);
    expect(document.body.textContent).not.toContain("Release this pub");
    if (age === "undated") expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(oldSession);
    else expect(parsePlanDraft(sessionStorage.getItem(PLAN_DRAFT_KEY))?.acceptedAnchor).toBeUndefined();
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(oldV1);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(oldV2);
    await openTune();
    await typeTuneQuery("Clapham tonight");
    await sortAgainFromTune();
    const generation = fetchMock.mock.calls.find(([input]) => String(input).includes("/api/plans/generate"))!;
    expect(JSON.parse(String(generation[1]?.body)).anchor).toBeUndefined();
  });

  it("preserves a complete handoff through session copies when all local writes fail", async () => {
    seedOlderSession(6);
    const savedAt = Date.now() - 500;
    const response = handoffRoute(false);
    expect(transferGeneratedRouteToDraft(response, localStorage, "map-generated", savedAt)).toBe(true);
    const local = blockStorageWrites("localStorage");
    const original = local.getItem(PLAN_ROUTE_DRAFT_V2_KEY);
    await mountComposer();
    expect(readPlanDraftEnvelope(sessionStorage)?.savedAt).toBe(new Date(savedAt).toISOString());
    await remountComposer();
    expectDisplayedRoute(["Handoff A", "Handoff B"], ["handoff-a", "handoff-b"]);
    expect(document.body.textContent).not.toContain(ROUTE_DETAILS_SAVE_FAILURE);
    const saved = await submitRecoveredRoute();
    expect(saved.context).toMatchObject({ nightArea: "clapham", stopCount: 2, transportConstraints: [] });
    expect(saved.groundingProof).toBe(response.groundingProof);
    expect(saved.anchor).toEqual({ venueId: "handoff-a", source: "near", outcome: "route" });
    expect(saved.status).toBeUndefined();
    expect(saved.routeReadyAt).toBeUndefined();
    expect(local.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(original);
  });

  it("reports route loss when intake saves but neither route store saves an empty description", async () => {
    seedCountRecovery();
    await mountComposer();
    await openTune();
    await typeTuneQuery("");
    const local = localStorage;
    const oldRoute = local.getItem(PLAN_ROUTE_DRAFT_KEY)!;
    blockStorageWrites("sessionStorage");
    vi.stubGlobal("localStorage", {
      getItem: local.getItem.bind(local),
      setItem: (key: string, value: string) => {
        if (key === PLAN_ROUTE_DRAFT_KEY && value.length > oldRoute.length) throw new DOMException("Storage is full", "QuotaExceededError");
        local.setItem(key, value);
      },
      removeItem: local.removeItem.bind(local), clear: local.clear.bind(local),
      key: local.key.bind(local), get length() { return local.length; },
    } satisfies Storage);
    fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
      String(input).includes("/api/plans/generate") ? {
        ...GENERATED, inferredContext: { ...GENERATED.inferredContext, stopCount: 6 },
        stops: Array.from({ length: 6 }, (_, index) => ({ venueId: `new-${index}`, venueName: `New pub ${index} with a longer name for the larger route` })),
      } : [],
    ), { status: 200, headers: { "content-type": "application/json" } }));
    await act(async () => {
      const picker = document.querySelector<HTMLSelectElement>("#plan-context-stops")!;
      picker.value = "6";
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      const area = document.querySelector<HTMLSelectElement>("#plan-context-area")!;
      area.value = "clapham";
      area.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const savedBeforeGeneration = local.getItem(PLAN_ROUTE_DRAFT_KEY);
    await sortAgainFromTune();
    expect(document.querySelectorAll(".planStop__name")).toHaveLength(6);
    expect(readPlanIntakeDraft(local)?.answers.stopCount).toBe(6);
    expect(local.getItem(PLAN_ROUTE_DRAFT_KEY)).toBe(savedBeforeGeneration);
    expect([...document.querySelectorAll('[role="alert"]')].map((node) => node.textContent))
      .toContain("Your route could not be saved on this device. Keep this page open to keep it.");
    const generation = fetchMock.mock.calls.find(([input]) => String(input).includes("/api/plans/generate"))!;
    expect(JSON.parse(String(generation[1]?.body)).query).toBeUndefined();
    expect(JSON.parse(String(generation[1]?.body)).context.stopCount).toBe(6);
    expect(parsePlanDraft(sessionStorage.getItem(PLAN_DRAFT_KEY))?.requestedStopCount).toBeUndefined();
    const savedSession = sessionStorage.getItem(PLAN_DRAFT_KEY);
    const savedIntake = local.getItem(PLAN_INTAKE_STORAGE_KEY);
    await remountComposer();
    expectDisplayedRoute(["Pub A", "Pub B"], ["venue-a", "venue-b"]);
    await openTune();
    expectTuneDescriptionAndCount("", 6);
    expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(savedSession);
    expect(local.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(savedIntake);
    expect(readPlanDraftEnvelope(sessionStorage)?.savedAt).toBeNull();
  });

  it("shows the generated opening and travel gaps and replaces them on a new route", async () => {
    let missingEvidence = ["current_opening_hours", "terminal_get_home"];
    fetchMock.mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return new Response(JSON.stringify(url.includes("/api/plans/generate")
        ? { ...GENERATED, planningConfidence: { missingEvidence } } : []), { status: 200, headers: { "content-type": "application/json" } });
    });
    await mountComposer();
    await sortIt("Quiet in Clapham for 4");
    expect(document.body.textContent).toContain("Opening times are not checked.");
    expect(document.body.textContent).toContain("Check travel before you go.");
    expect(document.querySelectorAll(".planStop")).toHaveLength(2);
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent === "Add more pubs")?.click(); });
    const add = [...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Add another stop")!;
    await act(async () => { add.click(); });
    expect(document.body.textContent).toContain("Opening and travel checks are unavailable for this draft.");
    expect(document.body.textContent).not.toContain("Opening times are not checked.");
    await openTune();
    missingEvidence = [];
    await sortAgainFromTune();
    expect(document.body.textContent).not.toContain("Opening times are not checked.");
    expect(document.body.textContent).not.toContain("Check travel before you go.");
    expect(document.querySelectorAll(".planStop")).toHaveLength(2);
  });
});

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

describe("automatic First pint generation", () => {
  const proof = `${CLIENT_FRESH_PROOF_PAYLOAD}.first-pint-client-fixture`;
  const operationKey = "first-pint-operation";

  function useParsedGenerationContext(): void {
    fetchMock.mockImplementation(async (input, init) => {
      if (!String(input).includes("/api/plans/generate")) return new Response("[]");
      const parsed = await parsePlanGenerationRequest(new Request("http://localhost/api/plans/generate", {
        method: "POST", body: init?.body,
      }));
      if (!parsed.ok) throw new Error(parsed.message);
      const inferredContext = reconcilePlanContext(parsed.value.query, parsed.value.context, parsed.value.intake, new Date(), parsed.value.planStartIso).context;
      return new Response(JSON.stringify({ ...GENERATED, inferredContext, groundingProof: proof, operationKey }), {
        headers: { "content-type": "application/json" },
      });
    });
  }

  // The accepted First pint contract uses the displayed schedule, including
  // time spent on the page and a manual exact time without an intake preset.
  it.each([
    { scenario: "the reader waits across a quarter-hour boundary", mountedAt: "2026-11-05T18:29:00.000Z", submittedAt: "2026-11-05T18:31:00.000Z", initialStart: "2026-11-05T18:45", manualStart: null, expectedPlanStartIso: "2026-11-05T18:45:00.000Z", expectedDaypart: "after_work" },
    { scenario: "the reader manually chooses 20:00 without a preset", mountedAt: "2026-11-05T09:00:00.000Z", submittedAt: "2026-11-05T09:00:00.000Z", initialStart: "2026-11-05T18:00", manualStart: "2026-11-05T20:00", expectedPlanStartIso: "2026-11-05T20:00:00.000Z", expectedDaypart: "evening" },
  ])("keeps the displayed schedule authoritative when $scenario", async ({ scenario, mountedAt, submittedAt, initialStart, manualStart, expectedPlanStartIso, expectedDaypart }) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(mountedAt));
    onTestFinished(() => { vi.useRealTimers(); });
    useParsedGenerationContext();
    await mountComposer();
    await sortIt("Quiet in Clapham for 4, not pricey");
    const time = document.querySelector<HTMLInputElement>("#plan-time")!;
    expect(time.value).toBe(initialStart);
    if (manualStart) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(time, manualStart);
        time.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(readPlanDraftEnvelope(sessionStorage)?.draft.startTime).toBe(manualStart);
      await vi.waitFor(() => expect(document.querySelector(".planComposer__routeStale")).not.toBeNull(), { timeout: 4000 });
    }
    vi.setSystemTime(new Date(submittedAt));
    await openTune();
    await sortAgainFromTune();
    const calls = fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate"));
    expect(calls).toHaveLength(2);
    const sent = JSON.parse(String(calls[1]![1]?.body));
    expect(sent.planStartIso).toBe(expectedPlanStartIso);
    expect(sent.context).not.toHaveProperty("daypart");
    expect(sent.intake.timeWindow).toBeNull();
    expect(time.value).toBe(manualStart ?? initialStart);
    await openTune();
    const tuneDaypart = document.querySelector<HTMLSelectElement>("#plan-context-time")?.value;
    const savedRoute = JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!);
    expect(tuneDaypart, JSON.stringify({
      scenario, displayedFirstPint: time.value, tuneDaypart,
      generatedDaypart: savedRoute.nightContext.daypart, expectedDaypart, request: sent,
    })).toBe(expectedDaypart);
  });
});

// NOBODY SILENTLY LOSES TONIGHT (captain, 16 Oct 2026). From 22:30 London the
// default First pint is tomorrow at 19:00, because a first pint near midnight
// is not a night out. That left a reader standing in the night with no default
// for it, and a summary that never said which night it was.
describe("the First pint beside a night the default stepped over", () => {
  function startField(): HTMLInputElement {
    return document.querySelector<HTMLInputElement>("#plan-time")!;
  }

  function tonightChoice(): HTMLButtonElement | null {
    return document.querySelector<HTMLButtonElement>('[data-testid="plan-tonight-choice"]');
  }

  function summary(): string {
    return document.querySelector('[data-testid="plan-route-summary"]')?.textContent ?? "";
  }

  it("defaults to tomorrow at 19:00 and offers tonight in one tap, with its date", async () => {
    // 21:45 UTC is 22:45 BST: past the cutoff.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-15T21:45:00.000Z"));
    onTestFinished(() => { vi.useRealTimers(); });
    await mountComposer();
    await sortIt("Quiet in Clapham for 4");

    expect(startField().value).toBe("2026-10-16T19:00");
    expect(summary()).toContain("Fri 16 Oct, 19:00");

    const tonight = tonightChoice();
    expect(tonight).not.toBeNull();
    expect(tonight!.textContent).toBe("Tonight, Thu 15 Oct, 23:00");

    await act(async () => { tonight!.click(); });
    await settle();

    expect(startField().value).toBe("2026-10-15T23:00");
    expect(summary()).toContain("Thu 15 Oct, 23:00");
    // The choice is made, so the door closes.
    expect(tonightChoice()).toBeNull();
  });

  // The slot was latched at mount, so a reader who described a night and sorted
  // it before tapping wrote a quarter-hour that had already passed: the lock
  // then refuses the start it was handed, with nothing on screen saying so.
  it("writes the slot the clock says on the tap, not the one it was offered at", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-15T21:45:00.000Z"));
    onTestFinished(() => { vi.useRealTimers(); });
    await mountComposer();
    await sortIt("Quiet in Clapham for 4");
    expect(tonightChoice()!.textContent).toBe("Tonight, Thu 15 Oct, 23:00");

    // Twenty minutes of describing and sorting later, 23:00 is behind us.
    vi.setSystemTime(new Date("2026-10-15T22:05:00.000Z"));
    const tonight = tonightChoice()!;
    await act(async () => { tonight.click(); });
    await settle();

    expect(startField().value).toBe("2026-10-15T23:30");
    expect(summary()).toContain("Thu 15 Oct, 23:30");
    // And the start the lock reads is still ahead of now.
    expect(resolveFutureLondonStartIso(startField().value, null, new Date()))
      .toBe("2026-10-15T22:30:00.000Z");
  });

  // Near the end of the night the rounding runs out of slots: the next quarter
  // lands on the NEXT night, so there is nothing left to step back to. The tap
  // used to fall through to the late default - 19:00 the following evening -
  // under a label naming the small hours, with nothing on screen saying so.
  it("writes nothing rather than a night its label does not name", async () => {
    // 03:28 UTC is 04:28 BST: the last few minutes with a slot left.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-16T03:28:00.000Z"));
    onTestFinished(() => { vi.useRealTimers(); });
    await mountComposer();
    await sortIt("Quiet in Clapham for 4");
    expect(tonightChoice()!.textContent).toBe("Tonight, Fri 16 Oct, 04:45");

    // A start the reader chose, so a wrong write is visible rather than hidden
    // behind the default the door would otherwise have fallen back to.
    const field = startField();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "2026-10-18T19:00");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    expect(startField().value).toBe("2026-10-18T19:00");

    // 03:35 UTC is 04:35 BST: the next quarter is 05:00, which is the next
    // night, so the door has nothing to offer and must write nothing.
    vi.setSystemTime(new Date("2026-10-16T03:35:00.000Z"));
    const tonight = tonightChoice()!;
    await act(async () => { tonight.click(); });
    await settle();

    expect(startField().value).toBe("2026-10-18T19:00");
    expect(summary()).toContain("Sun 18 Oct, 19:00");
    expect(document.querySelector("#plan-time")?.getAttribute("aria-invalid")).toBeNull();
  });
});

describe("sorting again from Tune details", () => {
  it("keeps the busy button focusable while the sort is in flight, and a second press asks nothing", async () => {
    await mountComposer();
    await sortIt("Quiet in Clapham for 4");
    await openTune();
    let answer: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation((input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return url.includes("/api/plans/generate")
        ? new Promise<Response>((resolve) => { answer = resolve; })
        : Promise.resolve(new Response("[]", { status: 200, headers: { "content-type": "application/json" } }));
    });
    const generateCalls = () => fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate")).length;
    const before = generateCalls();

    const again = [...document.querySelectorAll<HTMLButtonElement>("[role='dialog'] button")].find((button) => button.textContent === "Plan it again")!;
    await act(async () => { again.focus(); again.click(); });
    await settle();

    // A disabled button cannot hold focus, so the browser would drop it to the
    // page body while the sheet is still open.
    expect(again.textContent).toBe("Planning…");
    expect(again.disabled).toBe(false);
    expect(again.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(again);
    await act(async () => { again.click(); });
    await settle();
    expect(generateCalls()).toBe(before + 1);

    await act(async () => {
      answer(new Response(JSON.stringify(GENERATED), { status: 200, headers: { "content-type": "application/json" } }));
    });
    await settle();
    await settle();
    expect(document.querySelector("[role='dialog']")).toBeNull();
    expect(document.activeElement?.id).toBe("plan-route-status");
  });
});

describe("a refresh that comes back with no route", () => {
  it.each([
    ["no pubs match", { stops: [] }, "No venues matched that ask. Try a nearby area or a broader mood."],
    ["the kept pub is in the way", { outcome: "anchor-conflict", message: "That pub is shut at that time." }, "That pub is shut at that time."],
  ])("keeps the route and says why when %s", async (_case, answer, said) => {
    await mountComposer();
    await sortIt("Quiet in Clapham for 4");
    await openTune();
    fetchMock.mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return new Response(JSON.stringify(url.includes("/api/plans/generate") ? answer : []), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    await sortAgainFromTune();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await settle();

    expect(document.querySelector("[role='dialog']")).toBeNull();
    expect(document.querySelector("#plan-route-status")?.textContent).toBe(said);
    expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(["Pub A", "Pub B"]);
  });
});

describe("an accepted place the venue index has no name for", () => {
  const HELD = "venue-held";

  function holdAcceptedPlace(): void {
    writePlanningIntent({
      source: "near",
      cityId: "london",
      acceptedVenueId: HELD,
      acceptedArea: { kind: "night-patch", id: "soho" },
      startsAt: null,
      displayEvidence: { kind: "directory", observedAt: null },
    });
  }

  function serveIndex(...reads: Array<unknown[] | number>): void {
    const path = planComposerVenueIndexPath("london");
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url !== path) return new Response("{}", { status: 404 });
      const read = reads.length > 1 ? reads.shift()! : reads[0]!;
      return typeof read === "number"
        ? new Response("<html></html>", { status: read })
        : new Response(JSON.stringify(read), { status: 200, headers: { "content-type": "application/json" } });
    }));
  }

  const stopNames = () => [...document.querySelectorAll("li.planStop")].map((card) =>
    card.querySelector(".planStop__name")?.textContent ?? card.querySelector<HTMLInputElement>(".planStop__find")?.getAttribute("aria-label"));
  const panel = () => document.querySelector("[aria-label='Accepted plan context']");
  const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label='${label}']`)!;

  async function click(target: HTMLElement): Promise<void> {
    await act(async () => { target.click(); });
    await settle();
  }

  // The cards are their own chunk. Wait for them, so a test never passes only
  // because an earlier test in the file had already loaded it.
  async function mountHeld(): Promise<void> {
    await mountComposer();
    await vi.waitFor(() => {
      if (!document.querySelector("li.planStop")) throw new Error("the stop cards have not mounted");
    }, { timeout: 4000 });
  }

  // Without a held Stop 1 only the event pub has a source, so the drinker sees it start the route before choosing.
  it.each([[true, false, false], [true, true, false], [false, false, false], [true, false, true]])("adds an event pub to a Plan (held Stop 1: %s, reload between: %s, empty card: %s) and keeps the drinker's order through the refresh", async (heldFirst, reload, emptyCard) => {
    const existing = { id: "venue-existing", name: "The Existing Arms" };
    const b = { id: "venue-b", name: "Pub B" };
    const accepted = { id: HELD, name: "The Accepted Arms" };
    const held = heldFirst ? writePlanningIntent({
      source: "near", cityId: "london", acceptedVenueId: existing.id, acceptedArea: null, startsAt: null,
      displayEvidence: { kind: "directory", observedAt: null },
    }) : null;
    sessionStorage.setItem(PLAN_DRAFT_KEY, JSON.stringify({
      title: "Saved night", creatorName: "K", startTime: "", conciergeQuery: "Soho",
      ...(held ? { acceptedAnchor: { venueId: existing.id, source: held.source, cityId: held.cityId, acceptedArea: null, startsAt: null, expiresAt: held.expiresAt } } : {}),
      stops: [existing, b].map((venue, index) => ({ key: index + 1, venueId: venue.id, venueName: venue.name })),
    }));
    writePlanningIntent({
      source: "tonight", cityId: "london", acceptedVenueId: accepted.id,
      acceptedArea: null, startsAt: new Date(Date.now() + 7_200_000).toISOString(),
      displayEvidence: { kind: "whats-on", observedAt: null },
    });
    serveIndex([accepted, existing, b]);
    const order = heldFirst ? [existing, b, accepted] : [accepted, existing, b];

    await mountHeld();
    await click([...document.querySelectorAll("button")].find((node) => node.textContent === (heldFirst ? "Add The Accepted Arms as a stop" : "Start at The Accepted Arms"))!);
    expect(stopNames()).toEqual(order.map((venue) => venue.name));
    expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({
      startTime: "", ...(held ? { acceptedAnchor: { venueId: existing.id } } : {}), stops: order.map((venue) => ({ venueId: venue.id })),
    });
    if (reload) { const mounted = root!; await act(async () => { mounted.unmount(); }); host?.remove(); await mountHeld(); }
    await act(async () => { [...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent === "Add more pubs")?.click(); });
    if (emptyCard) await click([...document.querySelectorAll("button")].find((node) => node.textContent?.trim() === "Add another stop")!);

    await vi.waitFor(() => expect(document.querySelector(".planComposer__regenerate")?.textContent).toBe("Regenerate route"), { timeout: 4000 });
    await click(document.querySelector<HTMLButtonElement>(".planComposer__regenerate")!);
    const sent = vi.mocked(fetch).mock.calls.find(([input]) => String(input).includes("/api/plans/generate"));
    expect(JSON.parse(String(sent?.[1]?.body))).toMatchObject({
      anchor: { venueId: order[0]!.id, source: heldFirst ? "near" : "tonight", venueIds: order.map((venue) => venue.id) },
      context: { stopCount: 3 },
    });
    expect(String(sent?.[1]?.body)).not.toContain('"stopCount":4');
  });

  it.each([false, true])("keeps a pub added from Add more pubs through the refresh (reload between: %s)", async (reload) => {
    const a = { id: "venue-a", name: "Pub A", lat: 51.5, lng: -0.1 };
    const b = { id: "venue-b", name: "Pub B", lat: 51.501, lng: -0.1 };
    const c = { id: "venue-c", name: "Pub C", lat: 51.502, lng: -0.1 };
    sessionStorage.setItem(PLAN_DRAFT_KEY, JSON.stringify({
      title: "Saved night", creatorName: "K", startTime: "", conciergeQuery: "Soho",
      stops: [a, b].map((venue, index) => ({ key: index + 1, venueId: venue.id, venueName: venue.name })),
    }));
    serveIndex([a, b, c]);
    await mountHeld();
    await click([...document.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent === "Add more pubs")!);
    // The keyboard's Search key never submits, and so never locks, the plan.
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    document.querySelector<HTMLInputElement>('.planAddMore input[type="search"]')!.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    await click(button("Add Pub C"));
    expect(stopNames()).toEqual(["Pub A", "Pub B", "Pub C"]);
    if (reload) { const mounted = root!; await act(async () => { mounted.unmount(); }); host?.remove(); await mountHeld(); }

    await vi.waitFor(() => expect(document.querySelector(".planComposer__regenerate")?.textContent).toBe("Regenerate route"), { timeout: 4000 });
    await click(document.querySelector<HTMLButtonElement>(".planComposer__regenerate")!);
    const sent = vi.mocked(fetch).mock.calls.find(([input]) => String(input).includes("/api/plans/generate"));
    expect(JSON.parse(String(sent?.[1]?.body))).toMatchObject({
      anchor: { venueIds: ["venue-a", "venue-b", "venue-c"] },
      context: { stopCount: 3 },
    });
  });

  it("makes a plan from a typed description while a pub is held", async () => {
    holdAcceptedPlace();
    const path = planComposerVenueIndexPath("london");
    const generated = { ...GENERATED, stops: [{ venueId: HELD, venueName: "The Held Arms", reason: "Your pick." }, GENERATED.stops[1]] };
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === path) {
        return new Response(JSON.stringify([{ id: HELD, name: "The Held Arms" }]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (!url.includes("/api/plans/generate")) return new Response("{}", { status: 404 });
      sent.push(JSON.parse(String(init?.body)));
      // The route's own request parser, so the composer is held to what the API accepts.
      const parsed = await parsePlanGenerationRequest(new Request("http://localhost/api/plans/generate", { method: "POST", body: init?.body }));
      return parsed.ok
        ? new Response(JSON.stringify(generated), { status: 200, headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify({ error: { code: parsed.code, message: parsed.message } }), { status: parsed.status, headers: { "content-type": "application/json" } });
    }));
    await mountHeld();

    const field = document.querySelector<HTMLInputElement>("#plan-concierge-query")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "quiet pints after work");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click([...document.querySelectorAll("button")].find((node) => node.textContent?.trim() === "Make a plan")!);
    await vi.waitFor(() => {
      if (stopNames().length < 2) throw new Error(`the generated route has not mounted: ${document.querySelector("#plan-composer [role='alert']")?.textContent ?? ""}`);
    }, { timeout: 4000 });

    expect(stopNames()).toEqual(["The Held Arms", "Pub B"]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      query: "quiet pints after work",
      anchor: { venueId: HELD, acceptedArea: { kind: "night-patch", id: "soho" } },
      intake: {
        area: { kind: "night-patch", id: "soho" },
        timeWindow: null,
        groupSize: null,
        budget: null,
        skipped: ["time-window", "group-size", "budget", "accessibility"],
      },
    });
    expect(panel()?.textContent).toContain("The Held Arms");
  });

  it.each([
    ["Three quiet pints for 4", "piccadilly-soho"],
    ["Three quiet pints in Clapham for 4", "clapham"],
  ] as const)("uses the held location unless the description supplies an area: %s", async (query, nightArea) => {
    writePlanningIntent({
      source: "near", cityId: "london", acceptedVenueId: HELD,
      acceptedArea: null, startsAt: null,
      displayEvidence: { kind: "directory", observedAt: null },
    });
    const sent: Array<{ context?: { stopCount?: number }; intake?: { stopCount?: number } }> = [];
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === planComposerVenueIndexPath("london")) {
        return Response.json([{ id: HELD, name: "The Held Arms", lat: 51.513, lng: -0.132 }]);
      }
      sent.push(JSON.parse(String(init?.body)));
      const parsed = await parsePlanGenerationRequest(new Request("http://localhost/api/plans/generate", { method: "POST", body: init?.body }));
      if (!parsed.ok) return Response.json({ error: { message: parsed.message } }, { status: parsed.status });
      return Response.json({
        ...handoffRoute(true), grounded: true, anchored: true, routeReady: true, anchorVenueId: HELD,
        groundingProof: `${CLIENT_FRESH_PROOF_PAYLOAD}.held-area-test-signature`,
        inferredContext: { ...GENERATED.inferredContext, nightArea, stopCount: 3 },
        stops: [
          { venueId: HELD, venueName: "The Held Arms", reason: "Your pick." },
          GENERATED.stops[1],
          { venueId: "venue-c", venueName: "Pub C" },
        ],
      });
    }));
    await mountHeld();
    const field = document.querySelector<HTMLInputElement>("#plan-concierge-query")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, query);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click([...document.querySelectorAll("button")].find((node) => node.textContent?.trim() === "Make a plan")!);
    await vi.waitFor(() => expectDisplayedRoute(["The Held Arms", "Pub B", "Pub C"], [HELD, "venue-b", "venue-c"]));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.context?.stopCount).toBeUndefined();
    expect(sent[0]?.intake?.stopCount).toBeUndefined();
    expect(sent[0]).toMatchObject({
      context: { nightArea },
      anchor: { venueId: HELD, acceptedArea: null },
    });
    if (nightArea === "piccadilly-soho") {
      expect(sent[0]).toMatchObject({ intake: { area: null, skipped: ["area", "time-window", "group-size", "budget", "accessibility"] } });
    }
    expect(JSON.parse(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)!)).toMatchObject({
      nightContext: { nightArea, stopCount: 3 },
    });
    expect(document.querySelector("#plan-composer [role='alert']")).toBeNull();
    await click([...document.querySelectorAll("button")].find((node) => node.textContent?.trim() === "Edit stops")!);
    await vi.waitFor(() => {
      expect(document.querySelector<HTMLButtonElement>('button[aria-label="Remove The Held Arms"]')?.disabled).toBe(true);
      expect(document.querySelector<HTMLButtonElement>('button[aria-label="Swap The Held Arms"]')?.disabled).toBe(true);
    });
    await vi.waitFor(() => expect(document.querySelector('button[aria-label="Remove Pub B"]')).not.toBeNull());
    await click(document.querySelector<HTMLButtonElement>('button[aria-label="Remove Pub B"]')!);
    expect([...document.querySelectorAll(".planStop__name")].map((node) => node.textContent)).toEqual(["The Held Arms", "Pub C"]);
    await act(async () => { root?.unmount(); });
    await act(async () => { root = createRoot(host!); root.render(createElement(PlanComposer)); });
    await settle();
    expect(document.body.textContent).not.toContain(ROUTE_DETAILS_SAVE_FAILURE);
    const title = document.querySelector<HTMLInputElement>("#plan-title")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(title, "A night out");
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await settle();
    expect(document.body.textContent).not.toContain(ROUTE_DETAILS_SAVE_FAILURE);
  });
});

registerPlanComposerAreaMismatchTest(mountComposer, sortIt, openTune);
registerPlanComposerSwapTest({ getFetchMock: () => fetchMock, generated: GENERATED, mountComposer, sortIt, settle });
registerPlanComposerPriceEstimateTests({ getFetchMock: () => fetchMock, generated: GENERATED, mountComposer });
