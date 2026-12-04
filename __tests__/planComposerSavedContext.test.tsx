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
}));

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
    useAuth: () => ({ ...original.useAuth(), user: null, session: null, loading: false, identityResolved: true }),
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
  expect(document.querySelector<HTMLButtonElement>('[aria-label="Remove The Anchor"]')?.disabled ?? true).toBe(true);
  expect(document.querySelector<HTMLButtonElement>('[aria-label="Swap The Anchor"]')?.disabled ?? true).toBe(true);
  const remove = document.querySelector<HTMLButtonElement>('[aria-label="Remove The George"]');
  expect(remove).not.toBeNull();
  await press(remove!);

  await act(async () => { root?.unmount(); });
  await act(async () => {
    root = createRoot(host!);
    root.render(createElement(PlanComposer));
  });
  await settle();
  expect(document.querySelector<HTMLButtonElement>('[aria-label="Remove The Anchor"]')?.disabled ?? true).toBe(true);
  expect(document.querySelector<HTMLButtonElement>('[aria-label="Swap The Anchor"]')?.disabled ?? true).toBe(true);
  expect(document.body.textContent).not.toContain("The George");

  const start = `${new Date().getUTCFullYear() + 1}-01-05T19:00`;
  await typeInto(document.querySelector<HTMLInputElement>("#plan-title")!, "Clapham with mates");
  await typeInto(document.querySelector<HTMLInputElement>("#plan-name")!, "Test host");
  await typeInto(document.querySelector<HTMLInputElement>("#plan-time")!, start);
  await press(buttonByText("Save crawl")!);

  const calls = vi.mocked(fetch).mock.calls;
  const post = calls.find(([input, init]) => requestUrl(input) === "/api/plans" && init?.method === "POST");
  const patch = calls.find(([input, init]) => requestUrl(input) === `/api/plans/${PLAN_ID}` && init?.method === "PATCH");
  expect(post).toBeDefined();
  expect(JSON.parse(String(post?.[1]?.body)).context.stopCount).toBe(2);
  expect(JSON.parse(String(post?.[1]?.body)).anchor).toEqual({ venueId: "pub-a", source: "near", outcome: "route" });
  expect(patch).toBeDefined();
  expect(JSON.parse(String(patch?.[1]?.body)).context.stopCount).toBe(2);
});
