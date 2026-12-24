// @vitest-environment jsdom

// A generated route edited by hand sends the new stop count on create.
// The follow-up metadata patch must send that same count.

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const saveAccess = vi.hoisted(() => ({ allowed: false }));
const navigate = vi.hoisted(() => vi.fn());
vi.mock("@/components/plan/usePlanActionAccount", () => ({
  usePlanActionAccount: () => () => saveAccess.allowed,
  usePlanActionRecovery: () => false,
}));
vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({ user: saveAccess.allowed ? { id: "test-host" } : null, session: null, identityResolved: true, providerAuthState: saveAccess.allowed ? "authenticated" : "signed-out" }),
}));
vi.mock("@/components/auth/useViewerHandle", () => ({ useViewerHandle: () => saveAccess.allowed ? "test_host" : null }));

vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) =>
    createElement("a", { href: String(href), className }, children),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/plan",
  useRouter: () => ({
    back: () => undefined,
    forward: () => undefined,
    refresh: () => undefined,
    push: navigate,
    replace: () => undefined,
    prefetch: () => Promise.resolve(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/abortableDelay", async (original) => (await import("./helpers/planComposerHarness")).composerDelayMock(await original<typeof import("@/lib/abortableDelay")>()));
vi.mock("@/lib/authedFetch", async (original) => (await import("./helpers/planComposerHarness")).composerAuthMocks(
  await original<typeof import("@/lib/authedFetch")>(), () => ({ signedIn: false, identityResolved: true }),
));

vi.mock("@/components/auth/AuthProvider", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/components/auth/AuthProvider")>();
  return {
    ...original,
    useAuth: () => ({ ...original.useAuth(), user: saveAccess.allowed ? { id: "test-host" } : null, session: null, loading: false, identityResolved: true }),
  };
});

vi.mock("@/lib/analytics", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/analytics")>();
  return { ...original, trackEvent: () => undefined, trackMeaningfulCoreAction: () => undefined, laneSourceFromSearch: () => null };
});

vi.mock("@/lib/analyticsErrorShown", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/analyticsErrorShown")>();
  return { ...original, trackErrorShown: () => undefined };
});

import PlanComposer from "@/components/plan/PlanComposer";
import { writePlanDraftEnvelope } from "@/lib/planDraft";
import { writePlanningIntent } from "@/lib/planningIntent";

const PLAN_ID = "21cd142b-122f-4b38-9260-b056d9e55e17";
const STOPS = [
  { venueId: "pub-a", venueName: "The Anchor" },
  { venueId: "pub-b", venueName: "The Crown" },
  { venueId: "pub-c", venueName: "The George" },
];

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function buttonByText(text: string): HTMLButtonElement | null {
  return [...document.querySelectorAll<HTMLButtonElement>("button")]
    .find((button) => button.textContent?.trim() === text) ?? null;
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  saveAccess.allowed = true;
  navigate.mockClear();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/plan");
  localStorage.setItem("pubmaxx:plan-route-draft:v1", JSON.stringify({
    savedAt: new Date().toISOString(),
    stops: STOPS,
    planAnchor: { venueId: "pub-a", source: "near", outcome: "route" },
    nightContext: {
      nightArea: "clapham",
      daypart: "evening",
      partyType: "friends",
      budget: "standard",
      stopCount: 3,
    },
    routeStale: false,
  }));
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input, init) => {
    const url = requestUrl(input);
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "POST" && url === "/api/plans") {
      return Response.json({
        created: true,
        grounded: false,
        memberToken: "host-token",
        plan: { plan: { id: PLAN_ID, status: "draft" }, stops: STOPS.slice(0, 2) },
      }, { status: 201 });
    }
    if (method === "PATCH" && url === `/api/plans/${PLAN_ID}`) return Response.json({});
    return Response.json([]);
  }));
});

afterEach(async () => {
  if (root) await act(async () => { root?.unmount(); });
  root = null;
  host?.remove();
  host = null;
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

async function settle(): Promise<void> {
  await act(async () => { await vi.dynamicImportSettled(); });
}

async function press(target: HTMLElement): Promise<void> {
  await act(async () => { target.click(); });
  await settle();
}

async function typeInto(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

function expectLockedAnchor() {
  const editor = document.querySelector('section[aria-label="Add pubs"]');
  expect(editor).not.toBeNull();
  expect(document.querySelector(".planComposer__stops")?.textContent).toContain("The Anchor");
  for (const action of ["Remove", "Swap"]) {
    const control = document.querySelector<HTMLButtonElement>(`[aria-label="${action} The Anchor"]`);
    expect(control).not.toBeNull();
    expect(control?.disabled).toBe(true);
  }
}

it("keeps an edited anchored route and its stop count after reload", async () => {
  expect(writePlanningIntent({
    source: "near", cityId: "london", acceptedVenueId: "pub-a", acceptedArea: null,
    startsAt: null, displayEvidence: { kind: "directory", observedAt: null },
  })).not.toBeNull();
  host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = createRoot(host!);
    root.render(createElement(PlanComposer));
  });
  await settle();

  const edit = buttonByText("Edit stops");
  expect(edit, document.body.textContent?.slice(0, 400)).not.toBeNull();
  await press(edit!);
  expectLockedAnchor();
  const remove = document.querySelector<HTMLButtonElement>('[aria-label="Remove The George"]');
  expect(remove).not.toBeNull();
  await press(remove!);

  await act(async () => { root?.unmount(); });
  await act(async () => {
    root = createRoot(host!);
    root.render(createElement(PlanComposer));
  });
  await settle();
  expectLockedAnchor();
  expect(document.body.textContent).not.toContain("The George");

  const start = `${new Date().getUTCFullYear() + 1}-01-05T19:00`;
  await typeInto(document.querySelector<HTMLInputElement>("#plan-title")!, "Clapham with mates");
  await typeInto(document.querySelector<HTMLInputElement>("#plan-time")!, start);
  await press(buttonByText("Create & get invite link")!);
  await act(async () => { await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(`/plan/${PLAN_ID}#share`)); });

  const calls = vi.mocked(fetch).mock.calls;
  const post = calls.find(([input, init]) => requestUrl(input) === "/api/plans" && init?.method === "POST");
  const patches = calls.filter(([input, init]) => requestUrl(input) === `/api/plans/${PLAN_ID}` && init?.method === "PATCH");
  expect(post).toBeDefined();
  expect(JSON.parse(String(post?.[1]?.body)).context.stopCount).toBe(2);
  expect(JSON.parse(String(post?.[1]?.body)).anchor).toEqual({ venueId: "pub-a", source: "near", outcome: "route" });
  expect(patches).toHaveLength(1);
  const patch = patches.at(0);
  expect(patch).toBeDefined();
  if (!patch) throw new Error("The metadata patch was not sent");
  expect(JSON.parse(String(patch[1]?.body)).context.stopCount).toBe(2);
});

it("saves an anchor-only draft after adding a pub and reloading", async () => {
  const draft = JSON.parse(localStorage.getItem("pubmaxx:plan-route-draft:v1")!);
  draft.stops = STOPS.slice(0, 1);
  draft.planAnchor.outcome = "anchor-only";
  localStorage.setItem("pubmaxx:plan-route-draft:v1", JSON.stringify(draft));
  writePlanningIntent({
    source: "near", cityId: "london", acceptedVenueId: "pub-a", acceptedArea: null,
    startsAt: null, displayEvidence: { kind: "directory", observedAt: null },
  });
  const existingFetch = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (requestUrl(input).includes("/data/")) return Response.json([{ id: "pub-b", name: "The Crown" }]);
    return existingFetch(input, init);
  });
  host = document.createElement("div");
  document.body.append(host);
  await act(async () => { root = createRoot(host!); root.render(createElement(PlanComposer)); });
  await settle();
  await press(buttonByText("Edit stops")!);
  await typeInto(document.querySelector<HTMLInputElement>('input[type="search"]')!, "Crown");
  await vi.waitFor(() => expect(document.querySelector('[aria-label="Add The Crown"]')).not.toBeNull());
  await press(document.querySelector<HTMLElement>('[aria-label="Add The Crown"]')!);
  expectLockedAnchor();
  await act(async () => { root?.unmount(); });
  await act(async () => { root = createRoot(host!); root.render(createElement(PlanComposer)); });
  await settle();
  expectLockedAnchor();
  expect(document.body.textContent).toContain("The Crown");
  await typeInto(document.querySelector<HTMLInputElement>("#plan-title")!, "Clapham with mates");
  await typeInto(document.querySelector<HTMLInputElement>("#plan-time")!, `${new Date().getUTCFullYear() + 1}-01-05T19:00`);
  await press(buttonByText("Create & get invite link")!);
  await act(async () => { await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith(`/plan/${PLAN_ID}#share`)); });
  const post = vi.mocked(fetch).mock.calls.find(([input, init]) => requestUrl(input) === "/api/plans" && init?.method === "POST");
  expect(post).toBeDefined();
  expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
    anchor: { venueId: "pub-a", source: "near", outcome: "route" },
    context: { stopCount: 2 },
  });
  const patch = vi.mocked(fetch).mock.calls.find(([input, init]) => requestUrl(input) === `/api/plans/${PLAN_ID}` && init?.method === "PATCH");
  expect(patch).toBeDefined();
  expect(JSON.parse(String(patch?.[1]?.body)).context.stopCount).toBe(2);
});

it("says a reopened draft is back, and Start over clears it", async () => {
  writePlanningIntent({
    source: "near", cityId: "london", acceptedVenueId: "pub-a", acceptedArea: null,
    startsAt: null, displayEvidence: { kind: "directory", observedAt: null },
  });
  host = document.createElement("div");
  document.body.append(host);
  await act(async () => { root = createRoot(host!); root.render(createElement(PlanComposer)); });
  await settle();
  expect(document.querySelector('[role="status"].planDraftBack')?.textContent).toContain("Your draft is back.");
  expect(document.body.textContent).toContain("The George");

  await press(buttonByText("Start over")!);
  expect(document.querySelector(".planDraftBack")).toBeNull();
  expect(document.body.textContent).not.toContain("The George");
  expect(localStorage.getItem("pubmaxx:plan-route-draft:v1")).toBeNull();
  expect(sessionStorage.getItem("pubmax:planning-intent:v1")).toBeNull();

  await act(async () => { root?.unmount(); });
  await act(async () => { root = createRoot(host!); root.render(createElement(PlanComposer)); });
  await settle();
  expect(document.querySelector(".planDraftBack")).toBeNull();
  expect(document.body.textContent).not.toContain("The George");
  expect(document.body.textContent).not.toContain("The Anchor");
});

it.each(["remove", "time", "time before Edit stops", "start"] as const)("restores a map route after a %s edit without a false save failure", async (edit) => {
  const proof = `${btoa(JSON.stringify({ expiresAt: Date.now() + 3600000 }))}.signature`;
  localStorage.setItem("pubmaxx:plan-route-draft:v1", JSON.stringify({
    ...JSON.parse(localStorage.getItem("pubmaxx:plan-route-draft:v1")!),
    stops: STOPS.map((stop) => ({ ...stop, reason: "Close by." })),
    planAnchor: { venueId: "pub-a", source: "map-search", outcome: "route" },
    groundingProof: proof, createOperationKey: "create-map-route",
  }));
  const { savedAt } = JSON.parse(localStorage.getItem("pubmaxx:plan-route-draft:v1")!);
  writePlanDraftEnvelope({
    title: "Tonight in Clapham", creatorName: "", conciergeQuery: "", cityId: "london",
    startTime: `${new Date().getUTCFullYear() + 1}-01-04T19:00`,
    stops: STOPS.map((stop, index) => ({ key: index + 1, ...stop })),
    routeReference: { savedAt, operationKey: "create-map-route" },
    acceptedAnchor: { venueId: "pub-a", source: "map-search", cityId: "london", acceptedArea: null, startsAt: null, expiresAt: new Date(Date.now() + 3600000).toISOString() },
  }, "planning-intent", sessionStorage, Date.parse(savedAt));
  window.history.replaceState(null, "", "/plan?build=1");
  host = document.createElement("div");
  document.body.append(host);
  const open = async () => {
    if (root) await act(async () => { root?.unmount(); });
    await act(async () => { root = createRoot(host!); root.render(createElement(PlanComposer)); });
    await settle();
  };
  const stored = () => ({
    route: JSON.parse(localStorage.getItem("pubmaxx:plan-route-draft:v1")!),
    draft: JSON.parse(sessionStorage.getItem("pubmax:plan-draft:v2")!).draft,
  });
  await open();
  if (edit === "start") await press(buttonByText("Release this pub")!);
  const setTime = () => typeInto(document.querySelector<HTMLInputElement>("#plan-time")!, `${new Date().getUTCFullYear() + 1}-01-05T19:00`);
  if (edit === "time before Edit stops") await setTime();
  await press(buttonByText("Edit stops")!);
  if (edit === "remove") await press(document.querySelector<HTMLElement>('[aria-label="Remove The George"]')!);
  if (edit === "start") await press(document.querySelector<HTMLElement>('[aria-label="Remove The Anchor"]')!);
  if (edit === "time") await setTime();
  const ids = { remove: ["pub-a", "pub-b"], time: ["pub-a", "pub-b", "pub-c"], "time before Edit stops": ["pub-a", "pub-b", "pub-c"], start: ["pub-b", "pub-c"] }[edit];
  for (let reload = 0; reload < 3; reload += 1) {
    if (reload) await open();
    const { route, draft } = stored();
    expect(document.body.textContent).not.toContain("could not be saved");
    expect(draft.stops.map((stop: { venueId: string }) => stop.venueId)).toEqual(ids);
    expect(draft.acceptedAnchor?.venueId).toBe(edit === "start" ? undefined : "pub-a");
    expect(route.planAnchor?.venueId).toBe(edit === "start" ? undefined : "pub-a");
    expect(Boolean(route.groundingProof) && !route.routeStale).toBe(false);
    expect(route.nightContext?.nightArea).toBe("clapham");
  }
});
