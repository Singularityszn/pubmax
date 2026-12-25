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
import { bindDeviceAccountOwner, markGuestTab } from "@/lib/deviceAccountIdentity";
import { ASK_PLAN_DRAFT_STORAGE_KEY } from "@/lib/ask/types";
import { noteLinkSignIn, noteTabAttempt } from "@/lib/guestPlanProof";
import { readPlanDraftEnvelope, writePlanDraftEnvelope } from "@/lib/planDraft";
import { PLAN_LOCAL_KEYS } from "@/lib/planDraftStorage";
import { forgetTabPlan, holdGuestPlanForLink, keepGuestPlanForSignIn, noteTabWrote } from "@/lib/planSignIn";
import { settlePlanComposer as settle } from "./helpers/planComposerHarness";
import { planRequestQuestion, pressStartNewRequest } from "./helpers/planRequestQuestion";
import { registerPlanSaveSuite, fetchMock, generatedProofFixture, generateFromDescription, mountComposer, pinClock, remountComposer, root, seedStaleRoute, START, T0 } from "./helpers/planRequestSaveHarness";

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
