// @vitest-environment jsdom

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, useInsertionEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";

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
import { bindDeviceAccountOwner, markGuestTab } from "@/lib/deviceAccountIdentity";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { noteLinkSignIn, noteTabAttempt } from "@/lib/guestPlanProof";
import { readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { PLAN_LOCAL_KEYS, PLAN_SESSION_KEYS } from "@/lib/planDraftStorage";
import { createPlanIntakeDraft } from "@/lib/planIntake";
import { PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, writePlanRouteDraftEnvelope } from "@/lib/planRouteDraft";
import { acceptMapVenue } from "@/lib/mapAcceptance";
import { giveBackOwnerPlan, setAsideOwnerPlan } from "@/lib/planOwnerHold";
import { forgetTabPlan, holdGuestPlanForLink, keepGuestPlanForSignIn, noteTabWrote } from "@/lib/planSignIn";
import { settlePlanComposer as settle } from "./helpers/planComposerHarness";
import { planRequestQuestion, pressStartNewRequest, startNewRequest } from "./helpers/planRequestQuestion";
import { registerPlanSaveSuite, blockStorageWrites, editInput, editTuneControl, fetchMock, generatedProofFixture, generateFromDescription, mountComposer, openTune, pinClock, remountComposer, REQUEST_FIELDS, root, seedStaleRoute, START, T0 } from "./helpers/planRequestSaveHarness";

registerPlanSaveSuite(authSeedFixture);

const NEW_REQUEST = "One pub in Clapham tonight";
const FRESH_ROUTE = "Your new description needs a fresh route";
const openLink = (search: string) => window.history.replaceState({}, "", `/plan?${search}`);
const sent = () => fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate"));
const firstStop = () => document.querySelector(".planStop__name")?.textContent;

async function press(label: string): Promise<void> {
  await act(async () => {
    [...document.querySelectorAll("button")].find((button) => button.textContent === label)!.click();
  });
  await settle();
}
const leavePalDraft = () => sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query: NEW_REQUEST, stopIds: [], stopNames: [], origin: "pal" }));
const askTheMap = (query: string, cityId = "manchester") => {
  sessionStorage.setItem(ASK_PLAN_DRAFT_STORAGE_KEY, JSON.stringify({ query, stopIds: [], stopNames: [], cityId, origin: "map" }));
  openLink(`city=${cityId}`);
};
const describedNight = () => document.querySelector<HTMLTextAreaElement>("#plan-describe-first-query, #plan-concierge-query")?.value;
const saveManchesterPlan = (savedAt = T0) => writePlanDraftEnvelope({
  title: "Night", creatorName: "Captain", startTime: START, conciergeQuery: "", cityId: "manchester",
  stops: [{ key: 1, venueId: "venue-manchester-b", venueName: "Pub B" }],
}, "manual", sessionStorage, savedAt);
const keepExistingPlan = () => press("Keep your existing plan");

it("asks before a link sends anything, and each answer outlives a reload", async () => {
  pinClock();
  seedStaleRoute();
  openLink(`query=${encodeURIComponent(NEW_REQUEST)}`);
  await mountComposer();
  expect(planRequestQuestion()?.textContent).toContain("Pub A");
  await remountComposer();
  expect(planRequestQuestion()).not.toBeNull();

  await keepExistingPlan();
  await vi.waitFor(() => expect(firstStop()).toBe("Pub A"));
  await remountComposer();
  expect(planRequestQuestion()).toBeNull();
  expect(firstStop()).toBe("Pub A");
  expect(sent()).toHaveLength(0);

  // The Pal leaves its draft in the tab too, and a plain visit never gives it to the saved plan.
  const keptEntry = window.history.state;
  leavePalDraft();
  openLink("");
  await remountComposer();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.conciergeQuery).toBe("");
  window.history.replaceState(keptEntry, "", `/plan?query=${encodeURIComponent(NEW_REQUEST)}`);
  await remountComposer();

  await pressStartNewRequest();
  expect(sent()).toHaveLength(1);
  await remountComposer();
  expect(planRequestQuestion()).toBeNull();
  expect(sent()).toHaveLength(1);
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.conciergeQuery).toBe(NEW_REQUEST);
});

it("opens the saved route when the link carries the same request", async () => {
  pinClock();
  await generateFromDescription(NEW_REQUEST);
  expect(sent()).toHaveLength(1);
  openLink(`query=${encodeURIComponent(NEW_REQUEST)}`);
  await remountComposer();
  expect(planRequestQuestion()).toBeNull();
  expect(firstStop()).toBe("Pub A");
  expect(sent()).toHaveLength(1);
});

it.each(["with the words", "before the words reached it"])("opens an onboarding request again when its own form was saved %s", async (saved) => {
  const search = (query: string) => openLink(`from=onboarding&query=${encodeURIComponent(query)}`);
  search(NEW_REQUEST);
  await mountComposer();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.conciergeQuery).toBe(NEW_REQUEST);
  if (saved !== "with the words") {
    writePlanDraftEnvelope({ ...readPlanDraftEnvelope(sessionStorage)!.draft, conciergeQuery: "" }, "manual", sessionStorage);
  }
  await remountComposer();
  expect(planRequestQuestion()).toBeNull();
  expect(describedNight()).toBe(NEW_REQUEST);

  search("Pubs in Camden, maximum £5 per pint");
  await remountComposer();
  expect(planRequestQuestion()?.textContent).toContain("Camden");
  expect(sent()).toHaveLength(0);
});

it("asks before an onboarding request replaces an answer the reader gave without words", async () => {
  openLink(`from=onboarding&query=${encodeURIComponent(NEW_REQUEST)}`);
  await mountComposer();
  await editInput(REQUEST_FIELDS, "");
  const five = () => document.querySelector<HTMLButtonElement>('.planStopCount button:nth-of-type(5)')!;
  await act(async () => five().click());
  await settle();
  expect(readPlanDraftEnvelope(sessionStorage)?.draft).toMatchObject({ conciergeQuery: "", requestIntake: { answers: { stopCount: 5 } } });

  await remountComposer();
  expect(planRequestQuestion()?.textContent).toContain("Existing plan: the plan you started");
  await keepExistingPlan();
  expect(five().getAttribute("aria-pressed")).toBe("true");
  expect(describedNight()).toBe("");
});

it("keeps a saved plan open when the link is for another city", async () => {
  pinClock();
  seedStaleRoute();
  openLink("city=manchester&query=Cheap%20pints%20tonight");
  await mountComposer();
  await keepExistingPlan();
  await vi.waitFor(() => expect(firstStop()).toBe("Pub A"));
  await remountComposer();
  expect(firstStop()).toBe("Pub A");
  expect(sent()).toHaveLength(0);

  await pressStartNewRequest();
  expect(window.location.search).toContain("city=manchester");
  expect(sent()).toHaveLength(1);

  await press("Restore previous plan");
  await vi.waitFor(() => expect(firstStop()).toBe("Pub A"));
});

it("brings a saved plan back in its own city after a link for another city", async () => {
  pinClock();
  seedStaleRoute();
  const link = "city=manchester&query=Cheap%20pints%20tonight";
  openLink(link);
  await mountComposer();
  await startNewRequest();
  await press("Restore previous plan");
  await vi.waitFor(() => expect(firstStop()).toBe("Pub A"));
  await remountComposer();
  expect(firstStop()).toBe("Pub A");

  // A second visit to the link has no answer of its own.
  openLink(link);
  await remountComposer();
  expect(firstStop()).toBe("Pub A");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.stops[0]?.venueName).toBe("Pub A");

  await pressStartNewRequest();
  expect(window.location.search).toContain("city=manchester");
  expect(sent()).toHaveLength(1);

  // The same choice while the new plan is empty, under an address that names a city and no request.
  for (const key of PLAN_SESSION_KEYS) sessionStorage.removeItem(key);
  for (const key of PLAN_LOCAL_KEYS) localStorage.removeItem(key);
  openLink("city=manchester");
  await remountComposer();
  await press("Restore previous plan");
  await vi.waitFor(() => expect(firstStop()).toBe("Pub A"));

  // Another city's link never hides the older plan the reader asks for by name.
  setAsideOwnerPlan(localStorage, sessionStorage, "private-test-account", true);
  saveManchesterPlan();
  giveBackOwnerPlan(localStorage, sessionStorage, "private-test-account", true, true);
  openLink("city=manchester");
  await remountComposer();
  // Both were saved at the same moment, so neither is called the newest.
  expect(document.body.textContent).toContain("The plan below starts at Pub B. Your other plan starts at Pub A.");
  await press("Open the plan from Pub A");
  await vi.waitFor(() => expect(firstStop()).toBe("Pub A"));
});

it("names the owner's two plans by their times, also when another tab brought the older one to the front", async () => {
  pinClock()(60_000);
  saveManchesterPlan(T0 + 60_000);
  setAsideOwnerPlan(localStorage, sessionStorage, "private-test-account", true);
  seedStaleRoute();
  giveBackOwnerPlan(localStorage, sessionStorage, "private-test-account", true, true);
  openLink("");
  await mountComposer();
  expect(firstStop()).toBe("Pub A");
  expect(document.body.textContent).toContain("The plan below is your older one. Your newest plan starts at Pub B.");
  await press("Open the newest plan");
  await vi.waitFor(() => expect(firstStop()).toBe("Pub B"));
});

it("asks before a link that only names another city replaces a saved plan", async () => {
  pinClock();
  seedStaleRoute();
  openLink("to=manchester-city-centre");
  await mountComposer();
  expect(planRequestQuestion()?.textContent).toContain("New request: A plan in Manchester");
  await remountComposer();
  await keepExistingPlan();
  await vi.waitFor(() => expect(firstStop()).toBe("Pub A"));
  await remountComposer();
  expect(planRequestQuestion()).toBeNull();
  expect(firstStop()).toBe("Pub A");

  leavePalDraft();
  await pressStartNewRequest();
  expect(window.location.search).toBe("?to=manchester-city-centre");
  await remountComposer();
  expect(planRequestQuestion()).toBeNull();
  expect(firstStop()).toBeUndefined();
  expect(describedNight()).toBe("");
  saveManchesterPlan();
  await remountComposer();
  expect(firstStop()).toBe("Pub B");

  await press("Restore previous plan");
  await vi.waitFor(() => expect(firstStop()).toBe("Pub A"));
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.stops[0]?.venueName).toBe("Pub A");
  const restoredEntry = window.history.state;
  await pressStartNewRequest();
  expect(window.location.search).toBe("?to=manchester-city-centre");
  expect(firstStop()).toBe("Pub B");

  // Back to the entry of the restored plan: its request is the plan that is open now.
  window.history.replaceState(restoredEntry, "", "/plan");
  await remountComposer();
  expect(planRequestQuestion()).toBeNull();
  expect(firstStop()).toBe("Pub B");

  // A map question for the restored plan's own city goes to that plan, as it does without a second plan.
  await press("Restore previous plan");
  expect(document.body.textContent).not.toContain(FRESH_ROUTE);
  askTheMap("Three pubs in Soho", "london");
  await remountComposer();
  expect(firstStop()).toBe("Pub A");
  expect(document.body.textContent).toContain(FRESH_ROUTE);
  expect(sent()).toHaveLength(0);
});

it("keeps the words of a map question for the new request, and an area picked by hand for the saved plan", async () => {
  pinClock();
  seedStaleRoute();
  const words = "Two pubs with a garden";
  askTheMap(words);
  await mountComposer();
  expect(planRequestQuestion()?.textContent).toContain(`New request: ${words}`);
  await keepExistingPlan();
  const keptEntry = window.history.state;

  openLink("");
  await remountComposer();
  expect(firstStop()).toBe("Pub A");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.conciergeQuery).toBe("");
  await openTune();
  await editTuneControl("area", "leeds-city-centre");
  expect(window.location.search).toBe("?city=leeds");
  await remountComposer();
  expect(planRequestQuestion()).toBeNull();
  expect(firstStop()).toBe("Pub A");

  window.history.replaceState(keptEntry, "", "/plan");
  await remountComposer();
  await pressStartNewRequest();
  expect(describedNight()).toBe(words);

  // Only a new question replaces the words of the open plan. A link without one leaves them alone.
  await editInput(REQUEST_FIELDS, "Typed by hand");
  openLink("city=manchester");
  await remountComposer();
  expect(describedNight()).toBe("Typed by hand");
  for (const cityId of ["manchester", "leeds"]) {
    askTheMap(`Darts in ${cityId}`, cityId);
    await remountComposer();
    expect(describedNight()).toBe(`Darts in ${cityId}`);
  }
  saveManchesterPlan();
  askTheMap("A pub with a fire");
  await remountComposer();
  expect(document.body.textContent).toContain(FRESH_ROUTE);

  // A second question is a request of its own, not the plan that already waits for that city.
  await press("Restore previous plan");
  askTheMap("A quiz tonight");
  await remountComposer();
  expect(planRequestQuestion()?.textContent).toContain("New request: A quiz tonight");

  // "Keep" with a second plan set aside: the words stay out of the kept plan, also after a reload and on plain /plan.
  await keepExistingPlan();
  await remountComposer();
  expect(document.body.textContent).not.toContain(FRESH_ROUTE);
  openLink("");
  await remountComposer();
  expect(firstStop()).toBe("Pub A");
  expect(document.body.textContent).not.toContain(FRESH_ROUTE);
});

it("keeps an open plan that holds only words when the map asks about the plan set aside", async () => {
  pinClock();
  seedStaleRoute();
  askTheMap("Two pubs with a garden");
  await mountComposer();
  await pressStartNewRequest();
  saveManchesterPlan();
  askTheMap("Darts in Leeds", "leeds");
  await remountComposer();
  await pressStartNewRequest();

  askTheMap("A quiz tonight");
  await remountComposer();
  expect(planRequestQuestion()?.textContent).toContain("Existing plan: Darts in Leeds");
  await keepExistingPlan();
  expect(describedNight()).toBe("Darts in Leeds");
  await remountComposer();
  expect(planRequestQuestion()).toBeNull();
  expect(describedNight()).toBe("Darts in Leeds");

  // A saved plan that the reader picks by name opens at once, beside the request that still waits.
  await press("Restore earlier plan 1");
  expect(planRequestQuestion()).toBeNull();
  expect(firstStop()).toBe("Pub A");
  await pressStartNewRequest();
  expect(describedNight()).toBe("A quiz tonight");
  await press("Restore earlier plan 1");
  expect(planRequestQuestion()).toBeNull();
  expect(describedNight()).toBe("Darts in Leeds");
  await press("Restore earlier plan 2");
  expect(firstStop()).toBe("Pub B");
});

it("offers no switch when this browser cannot hold both plans", async () => {
  pinClock();
  seedStaleRoute();
  const session = blockStorageWrites("sessionStorage");
  openLink(`query=${encodeURIComponent(NEW_REQUEST)}`);
  await mountComposer();
  expect(planRequestQuestion()?.textContent).toContain("This browser can't hold both.");
  await keepExistingPlan();
  expect(document.body.textContent).toContain("This browser can't hold your new request beside this plan.");
  expect(document.body.textContent).not.toContain("Start the new request");
  expect(readPlanDraftEnvelope(session)?.draft.stops[0]?.venueName).toBe("Pub A");
  expect(sent()).toHaveLength(0);
});

it("asks after a tap inside the app, where the first render still has the old address", async () => {
  pinClock();
  seedStaleRoute();
  window.history.replaceState({}, "", "/map");
  function Arrival() {
    // The router writes the new address in this phase, after the first render.
    useInsertionEffect(() => openLink(`query=${encodeURIComponent(NEW_REQUEST)}`), []);
    return createElement(PlanComposer);
  }
  const page = createRoot(document.body.appendChild(document.createElement("div")));
  onTestFinished(() => act(async () => page.unmount()));
  await act(async () => page.render(createElement(Arrival)));
  await settle();
  expect(planRequestQuestion()).not.toBeNull();
  expect(sent()).toHaveLength(0);
});

/** The guest asks for an emailed link here, and an account signs in from another tab. */
async function accountArrives(theirOwnLink: boolean): Promise<void> {
  const hour = Date.now() + 60 * 60_000;
  const values = new Map<string, string>();
  const linkTab = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
  await act(async () => {
    markGuestTab(localStorage, sessionStorage);
    keepGuestPlanForSignIn(localStorage, sessionStorage);
    noteTabAttempt(sessionStorage, "guest-link", hour);
    holdGuestPlanForLink(localStorage, sessionStorage, "guest-link", hour);
    noteLinkSignIn(localStorage, theirOwnLink ? "guest-link" : "another-link", `h.${btoa(JSON.stringify({ sub: "user-a" }))}.s`);
    bindDeviceAccountOwner("user-a", localStorage, linkTab);
    bindDeviceAccountOwner("user-a", localStorage, sessionStorage);
    authSeedFixture.user = { id: "user-a" };
    // The page checks the account before it knows whose plans these are.
    authSeedFixture.identityResolved = false;
    root!.render(createElement(PlanComposer));
  });
  await settle();
  await act(async () => {
    authSeedFixture.handle = "ana";
    authSeedFixture.identityResolved = true;
    root!.render(createElement(PlanComposer));
  });
  await settle();
}

async function guestOpensQuestion(): Promise<void> {
  authSeedFixture.user = null;
  authSeedFixture.handle = null;
  pinClock();
  seedStaleRoute();
  forgetTabPlan(sessionStorage); // A page load starts with nothing shown.
  for (const key of PLAN_LOCAL_KEYS) noteTabWrote(sessionStorage, key, localStorage.getItem(key));
  fetchMock.mockImplementation(async (input) => new Response(JSON.stringify(
    String(input).includes("/api/plans/generate") ? { ...generatedProofFixture(), stops: [{ venueId: "venue-b", venueName: "Pub B" }] } : [],
  ), { status: 200, headers: { "content-type": "application/json" } }));
  openLink(`query=${encodeURIComponent(NEW_REQUEST)}`);
  await mountComposer();
  expect(planRequestQuestion()).not.toBeNull();
}

it.each(["Keep your existing plan", "Start the new request"])("still asks after the guest's own link signs them in, and '%s' works", async (answer) => {
  await guestOpensQuestion();
  await accountArrives(true);
  expect(planRequestQuestion()?.textContent).toContain("Pub A");
  await press(answer);
  if (answer === "Start the new request") {
    await vi.waitFor(() => expect(firstStop()).toBe("Pub B"));
    await press("Restore previous plan");
  }
  await vi.waitFor(() => expect(firstStop()).toBe("Pub A"));
  await remountComposer();
  expect(firstStop()).toBe("Pub A");
  expect(sent()).toHaveLength(answer === "Start the new request" ? 1 : 0);
});

it("keeps the new route and the older plan behind it when the guest signs in after they chose", async () => {
  await guestOpensQuestion();
  await pressStartNewRequest();
  await accountArrives(true);
  expect(firstStop()).toBe("Pub B");
  await remountComposer();
  expect(firstStop()).toBe("Pub B");
  expect(sent()).toHaveLength(1);
  await press("Restore previous plan");
  await vi.waitFor(() => expect(firstStop()).toBe("Pub A"));
  expect(sent()).toHaveLength(1);
});

it.each(["the question", "the new route"])("clears both plans when somebody else signs in over %s, and sends nothing", async (open) => {
  await guestOpensQuestion();
  if (open === "the new route") await pressStartNewRequest();
  const before = sent().length;
  await accountArrives(false);
  for (const load of [async () => {}, remountComposer]) {
    await load();
    expect(planRequestQuestion()).toBeNull();
    expect(document.body.textContent).not.toMatch(/Pub [AB]|Restore previous plan/);
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toMatch(/Pub [AB]/);
  }
  expect(sent()).toHaveLength(before);
});

it.each([["city=manchester", false], [`query=${encodeURIComponent(NEW_REQUEST)}`, false], ["", true]])("gives the device's route to a guest who signs in at /plan?%s only when that page shows it (%s)", async (search, shown) => {
  authSeedFixture.user = null;
  authSeedFixture.handle = null;
  pinClock();
  seedStaleRoute();
  // Another guest made that route in another tab, so this tab has no record of it.
  sessionStorage.clear();
  forgetTabPlan(sessionStorage);
  openLink(search);
  await mountComposer();
  await accountArrives(true);
  expect(JSON.stringify({ ...localStorage }).includes("Pub A")).toBe(shown);
});

it.each(["another guest", "this guest"])("keeps a route that a request in this tab hides only for the guest who made it (%s)", async (maker) => {
  authSeedFixture.user = null;
  authSeedFixture.handle = null;
  pinClock();
  seedStaleRoute();
  sessionStorage.clear();
  forgetTabPlan(sessionStorage);
  if (maker === "this guest") for (const key of PLAN_LOCAL_KEYS) noteTabWrote(sessionStorage, key, localStorage.getItem(key));
  writePlanDraftEnvelope({ title: "", creatorName: "", startTime: START, conciergeQuery: NEW_REQUEST, stops: [], requestIntake: createPlanIntakeDraft() }, "manual", sessionStorage, T0 + 60_000);
  openLink("");
  await mountComposer();
  expect(firstStop()).toBeUndefined();
  await accountArrives(true);
  expect(describedNight()).toBe(NEW_REQUEST);
  expect(PLAN_LOCAL_KEYS.map((key) => localStorage.getItem(key) !== null)).toEqual([maker === "this guest", maker === "this guest", false]);
});

it.each([["Pub B", "venue-b", 1], ["Pub Z", "venue-a", 1], ["an expired Pub B", "venue-b", 25 * 60]])("keeps the displayed V1 route at sign-in and drops another guest's older V2 (%s)", async (venueName, venueId, minutes) => {
  authSeedFixture.user = null;
  authSeedFixture.handle = null;
  pinClock();
  expect(writePlanRouteDraftEnvelope({
    stops: [{ key: 1, venueId, venueName, alternatives: [] }],
    anchorVenueId: null, anchorSource: null, outcome: "unanchored", alternatives: [],
    nightContext: null, routeTotals: null, transportBasis: null, planningConfidence: null,
    warnings: [], groundingProof: null, operationKey: null, routeRevision: null, routeStale: true,
  }, "map-generated", localStorage, T0 - minutes * 60_000).v2).toBe(true);
  seedStaleRoute();
  sessionStorage.clear();
  forgetTabPlan(sessionStorage);
  noteTabWrote(sessionStorage, PLAN_ROUTE_DRAFT_KEY, localStorage.getItem(PLAN_ROUTE_DRAFT_KEY));
  openLink("");
  await mountComposer();
  expect(firstStop()).toBe("Pub A");
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toContain(venueName);
  await accountArrives(true);
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_KEY)).toContain("Pub A");
  expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBeNull();
});

it("drops another guest's route when a pub from the map opens in its place", async () => {
  authSeedFixture.user = null;
  authSeedFixture.handle = null;
  pinClock();
  seedStaleRoute();
  sessionStorage.clear();
  forgetTabPlan(sessionStorage);
  expect(acceptMapVenue({ cityId: "london", acceptedVenueId: "venue-c" }).accepted).toBe(true);
  openLink("build=1");
  await mountComposer();
  expect(document.body.textContent).not.toContain("Pub A");
  await accountArrives(true);
  expect(JSON.stringify({ ...localStorage })).not.toContain("Pub A");
});
