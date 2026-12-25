// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const auth = vi.hoisted(() => ({
  user: { id: "account-a" } as { id: string } | null,
  handle: "alice" as string | null,
  identityResolved: true,
  identityUnavailable: false,
  providerAuthState: "authenticated",
  retryIdentity: vi.fn(),
}));
vi.mock("next/navigation", () => {
  const router = { replace: vi.fn() };
  return { useRouter: () => router };
});
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => auth }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));

import PlanAccountGate from "@/components/plan/PlanAccountGate";
import { bindDeviceAccountOwner, emitDeviceIdentityChanged } from "@/lib/deviceAccountIdentity";

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

it("keeps an open draft during recovery only for its owner", async () => {
  bindDeviceAccountOwner("account-a", localStorage, sessionStorage);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = () => root.render(createElement(PlanAccountGate, null, createElement("input", { defaultValue: "Private plan" })));
  await act(async () => { render(); });
  const draft = host.querySelector("input");
  expect(draft?.value).toBe("Private plan");

  auth.user = null;
  auth.handle = null;
  auth.identityUnavailable = true;
  auth.providerAuthState = "unavailable";
  await act(async () => { render(); });
  expect(host.querySelector("input")).toBe(draft);

  await act(async () => {
    bindDeviceAccountOwner("account-b", localStorage, sessionStorage);
    emitDeviceIdentityChanged();
    render();
  });
  expect(host.querySelector("input")).toBeNull();

  auth.user = { id: "account-b" };
  auth.handle = "bob";
  auth.identityUnavailable = false;
  auth.providerAuthState = "authenticated";
  await act(async () => { render(); });
  expect(host.querySelector("input")).not.toBeNull();

  await act(async () => {
    auth.user = null;
    auth.handle = null;
    auth.providerAuthState = "signed-out";
    emitDeviceIdentityChanged();
    render();
  });
  expect(host.querySelector("input")).toBeNull();
  await act(async () => { root.unmount(); });
  host.remove();
});

it.each([
  { city: "london", replace: true },
  { city: "leeds", replace: true },
  { city: "london", replace: false },
])("asks before replacing a $city draft for a repeat night in Leeds (replace: $replace)", async ({ city, replace }) => {
  const { default: PlanPubReturn } = await import("@/components/plan/PlanPubReturn");
  const { readPlanningIntent } = await import("@/lib/planningIntent");
  const { PLAN_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY, PLAN_INTAKE_STORAGE_KEY } = await import("@/lib/planDraftStorage");
  const { readPlanDraftEnvelope } = await import("@/lib/planDraft");
  const { initialPlanManualArrivalStops, resolvePlanManualArrival } = await import("@/lib/planManualArrival");
  const draft = JSON.stringify({
    title: "Private Friday", creatorName: "Host", startTime: "", conciergeQuery: "", cityId: city, entryMode: "manual",
    stops: [{ key: 1, venueId: city === "leeds" ? "venue-lds-old" : "venue-old", venueName: "Old Arms" }],
  });
  sessionStorage.setItem(PLAN_DRAFT_KEY, draft);
  localStorage.setItem(PLAN_ROUTE_DRAFT_V2_KEY, "previous route");
  localStorage.setItem(PLAN_INTAKE_STORAGE_KEY, "previous answers");
  expect(readPlanDraftEnvelope(sessionStorage)?.draft.title).toBe("Private Friday");
  history.replaceState(null, "", "/plan?build=1&via=repeat&add=venue-lds-new&addCity=leeds");
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(replace);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ venue: { id: "venue-lds-new", name: "New Arms" } })));
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(createElement(PlanPubReturn, null, "Plan")));
    expect(host.textContent).toBe("Plan");
    const recoveredDraft = readPlanDraftEnvelope(sessionStorage)?.draft ?? null;
    const planningIntent = readPlanningIntent();
    if (!replace) expect(planningIntent).toBeNull();
    const arrival = resolvePlanManualArrival({ requested: true, planningIntent, recoveredDraft, handoff: null });
    const stops = initialPlanManualArrivalStops({ arrival, recoveredDraft, routeStops: null });
    expect(stops.map(stop => stop.venueId)).toEqual([replace ? "venue-lds-new" : "venue-old"]);
    expect(arrival.acceptedVenueId, arrival.notice ?? undefined).toBe(replace ? "venue-lds-new" : null);
    expect(arrival.draft?.title).toBe(replace ? undefined : "Private Friday");
    expect(confirm).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem(PLAN_DRAFT_KEY)).toBe(replace ? null : draft);
    expect(localStorage.getItem(PLAN_ROUTE_DRAFT_V2_KEY)).toBe(replace ? null : "previous route");
    expect(localStorage.getItem(PLAN_INTAKE_STORAGE_KEY)).toBe(replace ? null : "previous answers");
  } finally {
    await act(async () => root.unmount());
    confirm.mockRestore();
    vi.unstubAllGlobals();
    history.replaceState(null, "", "/plan");
  }
});

it("accepts only the active pub lookup and resets the result on a new visit", async () => {
  const { transitionPubLookup: change, idleLookup } = await import("@/lib/planPubLookup");
  const start = { phase: "loading", key: "a" } as const;
  const found = { phase: "ready", key: "a", pub: { id: "a", name: "Arms" } } as const;
  const failed = { phase: "failed", key: "a" } as const;
  for (const outcome of [found, failed]) {
    expect(change(idleLookup, start)).toBe(start);
    expect(change(start, outcome)).toBe(outcome);
    expect(change(start, { ...outcome, key: "b" })).toBe(start);
    expect(change(outcome, start)).toBe(start);
    expect(change(outcome, idleLookup)).toBe(idleLookup);
    expect(change(idleLookup, outcome)).toBe(idleLookup);
  }
});
