// @vitest-environment jsdom

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
  .IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, useInsertionEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";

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
import { noteLinkSignIn, noteTabAttempt } from "@/lib/guestPlanProof";
import { readPlanDraftEnvelope } from "@/lib/planDraft";
import { holdGuestPlanForLink, keepGuestPlanForSignIn } from "@/lib/planSignIn";
import { settlePlanComposer as settle } from "./helpers/planComposerHarness";
import { planRequestQuestion, pressStartNewRequest, startNewRequest } from "./helpers/planRequestQuestion";
import { registerPlanSaveSuite, blockStorageWrites, fetchMock, generatedProofFixture, generateFromDescription, mountComposer, pinClock, remountComposer, root, seedStaleRoute } from "./helpers/planRequestSaveHarness";

registerPlanSaveSuite(authSeedFixture);

const NEW_REQUEST = "One pub in Clapham tonight";
const openLink = (search: string) => window.history.replaceState({}, "", `/plan?${search}`);
const sent = () => fetchMock.mock.calls.filter(([input]) => String(input).includes("/api/plans/generate"));
const firstStop = () => document.querySelector(".planStop__name")?.textContent;

async function press(label: string): Promise<void> {
  await act(async () => {
    [...document.querySelectorAll("button")].find((button) => button.textContent === label)!.click();
  });
  await settle();
}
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

  // The same choice under an address that names a city and no request.
  openLink("city=manchester");
  await remountComposer();
  await press("Restore previous plan");
  await vi.waitFor(() => expect(firstStop()).toBe("Pub A"));
});

it("leaves the saved route alone when this browser cannot hold both plans", async () => {
  pinClock();
  seedStaleRoute();
  const session = blockStorageWrites("sessionStorage");
  openLink(`query=${encodeURIComponent(NEW_REQUEST)}`);
  await mountComposer();
  await startNewRequest();
  expect(planRequestQuestion()?.querySelector("[role='alert']")?.textContent).toContain("We could not switch plans.");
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
