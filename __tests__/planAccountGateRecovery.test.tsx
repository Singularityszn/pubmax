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
import { trackEvent } from "@/lib/analytics";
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

it("keeps the canonical pub for a crawl and out of a separate comparison vote", async () => {
  const { writePlanningIntent, readPlanningIntent } = await import("@/lib/planningIntent");
  history.replaceState(null, "", "/plan?build=1");
  auth.user = null;
  auth.handle = null;
  auth.identityUnavailable = false;
  auth.providerAuthState = "signed-out";
  writePlanningIntent({ source: "near", cityId: "london", acceptedVenueId: "venue-old", acceptedArea: null, startsAt: null, displayEvidence: { kind: "directory", observedAt: null } });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ venue: { id: "venue-canonical", name: "The Test Arms" } }) }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(createElement(PlanAccountGate, null, "Plan")); });
  expect(host.textContent).toContain("Sign in to add The Test Arms");
  expect(readPlanningIntent()).toMatchObject({ acceptedVenueId: "venue-canonical", source: "near" });
  const href = host.querySelector("a")?.getAttribute("href") ?? "";
  expect(new URL(href, location.origin).searchParams.get("from")).toContain("add=venue-canonical");

  const pubPage = "/plan?build=1&via=pub&add=venue-new&addCity=london";
  history.replaceState(null, "", pubPage);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ venue: { id: "venue-new", name: "The New Arms" } }));
  await act(async () => { root.render(createElement(PlanAccountGate, null, "Plan")); });
  expect(host.textContent).toContain("Sign in to add The New Arms");
  const pubHref = host.querySelector("a")?.getAttribute("href") ?? "";
  expect(new URL(pubHref, location.origin).searchParams.get("from")).toBe(pubPage);
  expect(readPlanningIntent()?.acceptedVenueId).toBe("venue-canonical");

  const vote = "/plan?shortlist=1&comparison=venue-a%2Cvenue-b";
  history.replaceState(null, "", vote);
  await act(async () => { root.render(createElement(PlanAccountGate, null, "Plan")); });
  const voteHref = host.querySelector("a")?.getAttribute("href") ?? "";
  expect(new URL(voteHref, location.origin).searchParams.get("from")).toBe(vote);
  expect(readPlanningIntent()?.acceptedVenueId).toBe("venue-canonical");
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
});

it("offers sign-in when the selected pub lookup fails", async () => {
  const { writePlanningIntent } = await import("@/lib/planningIntent");
  history.replaceState(null, "", "/plan?build=1");
  auth.user = null;
  auth.handle = null;
  auth.identityUnavailable = false;
  auth.providerAuthState = "signed-out";
  writePlanningIntent({ source: "map-search", cityId: "london", acceptedVenueId: "venue-old", acceptedArea: null, startsAt: null, displayEvidence: { kind: "directory", observedAt: null } });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(createElement(PlanAccountGate, null, "Plan")); });
  expect(host.textContent).toContain("Sign in to plan a crawl");
  expect(host.querySelector("a")?.textContent).toBe("Sign in");
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
});

it("records a vote sign-in request only when a guest selects the vote gate", async () => {
  auth.user = null;
  auth.handle = null;
  auth.identityUnavailable = false;
  auth.providerAuthState = "signed-out";
  history.replaceState(null, "", "/plan?shortlist=1&comparison=venue-a%2Cvenue-b");
  const read = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ options: [
    { venueId: "venue-a", venueName: "First Arms" }, { venueId: "venue-b", venueName: "Second Arms" },
  ] }) });
  vi.stubGlobal("fetch", read);
  vi.mocked(trackEvent).mockClear();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);

  await act(async () => { root.render(createElement(PlanAccountGate, null, "Vote")); });
  expect(host.textContent).toContain("First Arms");
  expect(host.textContent).toContain("Second Arms");
  expect(read).toHaveBeenCalledWith("/api/plans/shortlist?comparison=venue-a%2Cvenue-b", expect.anything());
  expect(trackEvent).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  await act(async () => { host.querySelector<HTMLAnchorElement>("a")?.click(); });

  expect(trackEvent).toHaveBeenCalledExactlyOnceWith("plan_shortlist_auth_requested");
  await act(async () => { root.unmount(); });
  host.remove();
  history.replaceState(null, "", "/plan");
});

it("restores an alias return using the canonical pub id", async () => {
  const { default: PlanPubReturn } = await import("@/components/plan/PlanPubReturn");
  const { readPlanningIntent, writePlanningIntent } = await import("@/lib/planningIntent");
  history.replaceState(null, "", "/plan?build=1&add=venue-old&addCity=london");
  writePlanningIntent({ source: "near", cityId: "london", acceptedVenueId: "venue-old", acceptedArea: null, startsAt: null, displayEvidence: { kind: "price", observedAt: null } });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ venue: { id: "venue-canonical", name: "The Test Arms" } }) }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(createElement(PlanPubReturn, null, "Plan")); });
  expect(readPlanningIntent()).toMatchObject({ acceptedVenueId: "venue-canonical", source: "near" });
  expect(host.textContent).toBe("Plan");

  history.replaceState(null, "", "/plan?build=1&via=pub&add=venue-canonical&addCity=london");
  await act(async () => { root.render(createElement(PlanPubReturn, null, "Plan")); });
  expect(readPlanningIntent()).toMatchObject({ acceptedVenueId: "venue-canonical", source: "map-search" });
  expect(host.textContent).toBe("Plan");
  await act(async () => { root.unmount(); });
  host.remove();
  vi.unstubAllGlobals();
});

it("says it is checking instead of sitting blank while the account is unresolved", async () => {
  history.replaceState(null, "", "/plan");
  auth.user = null;
  auth.handle = null;
  auth.identityResolved = false;
  auth.identityUnavailable = false;
  auth.providerAuthState = "unresolved";
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(createElement(PlanAccountGate, null, "Plan")); });
  expect(host.textContent).toContain("Checking your account…");
  expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
  await act(async () => { root.unmount(); });
  host.remove();
});

it("lets a pub open on a later visit after its first lookup failed", async () => {
  const { default: PlanPubReturn } = await import("@/components/plan/PlanPubReturn");
  const path = "/plan?build=1&via=pub&add=venue-retry&addCity=london";
  const read = vi.fn().mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({ venue: { id: "venue-retry", name: "The Arms" } }));
  vi.stubGlobal("fetch", read);
  const host = document.createElement("div");
  const root = createRoot(host);
  const visit = async (href: string) => {
    history.replaceState(null, "", href);
    await act(async () => { root.render(createElement(PlanPubReturn, null, "Plan")); });
  };
  try {
    await visit(path);
    expect(host.textContent).toContain("Couldn’t load this pub");
    await visit("/plan");
    await visit(path);
    expect(read).toHaveBeenCalledTimes(2);
    expect(host.textContent).toBe("Plan");
  } finally {
    await act(async () => root.unmount());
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
