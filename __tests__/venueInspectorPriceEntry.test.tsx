// @vitest-environment jsdom

import { act, createElement, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PriceEvidenceMission } from "@/lib/priceEvidenceMissions";

const account = vi.hoisted(() => ({
  configured: true, loading: false, identityResolved: true,
  providerAuthState: "signed-out", supabaseAuthState: "signed-out",
  user: null as { id: string } | null, handle: null as string | null,
  getCurrentUserId: (): string | null => account.user?.id ?? null,
}));
const missions = vi.hoisted(() => ({ current: null as PriceEvidenceMission | null }));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => account }));
vi.mock("@/components/auth/authContext", () => ({ useAuth: () => account }));
vi.mock("@/components/auth/SignInButton", () => ({ default: () => "Sign in" }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/map",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("@/lib/lastRideClient", () => ({ prefetchLastRide: vi.fn() }));
vi.mock("@/components/media/VenueImage", () => ({ default: () => null }));
vi.mock("@/components/map/inspector/VenuePhotosTab", () => ({ default: () => null }));
vi.mock("@/components/map/inspector/VenuePintsTab", () => ({ default: () => null }));
vi.mock("@/components/map/inspector/VenueMenuTab", () => ({ default: () => null }));
vi.mock("@/components/map/inspector/VenueStoryTab", () => ({ default: () => null }));
vi.mock("@/components/map/inspector/VenueAskTab", () => ({ default: () => null }));
vi.mock("@/components/map/inspector/VenueGettingHomeTab", () => ({ default: () => null }));
vi.mock("@/components/identity/ContributionGateDialog", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/components/identity/ContributionGateDialog")>(),
  ContributionGateDialog: () => null,
  useContributionGate: () => ({ requestContribution: vi.fn(), contributionGateDialog: null }),
}));
vi.mock("@/components/nearme/usePriceEvidenceMission", () => ({
  usePriceEvidenceMission: () => ({
    mission: missions.current, status: "ready", dismiss: vi.fn(),
    complete: () => { missions.current = null; },
  }),
}));
vi.mock("@/components/map/VenuePriceSubmit", () => ({
  default: ({ venueId, onLogged }: { venueId: string; onLogged: (id: string) => void }) =>
    createElement("button", { "data-testid": "price-form", onClick: () => onLogged(venueId) }, "Submit price"),
}));

import VenueInspector from "@/components/map/VenueInspector";
import { slimVenueToPin } from "@/lib/slimPins";

type Props = ComponentProps<typeof VenueInspector>;
const noop = () => {};
const venue = slimVenueToPin({
  id: "synthetic-price-entry", name: "The Test Arms", lat: 51.52, lng: -0.11,
  borough: "Camden", zone: 2, cheapestPrice: 4.7, kind: "pub",
});
const communityPrices: Props["communityPrices"] = {
  byVenueId: new Map(), signalsByVenueId: new Map(), freshestByVenueId: new Map(),
  venuePriceStatus: new Map([[venue.id, "ready"]]), noAlcoholIndexStatus: "idle",
  loadNoAlcoholIndex: noop, loadDrinkCategoryIndex: noop, drinkCategoryIndexStatus: new Map(),
  provisionalBaseVenueIds: new Set(), loadProvisionalBaseVenues: noop, loadVenue: noop,
  submit: async () => ({ ok: false, reason: "rejected", error: "Unused" }),
  submitVenueSignal: async () => ({ ok: true }), submitting: false,
  reportPrice: noop, reportedIds: new Set(),
};
const props: Props = {
  venue, phonePrice: true, latestContributorPrice: null, communityPrices,
  pintDrops: {
    dropsByVenueId: new Map(), venueDropStatus: new Map(),
    setComposerOpen: noop, seedComposerPrice: noop,
  } as unknown as Props["pintDrops"],
  userLocation: null, locationRequestStatus: "idle", onRequestLocation: noop, onClearLocation: noop,
  actionSummary: (onLog) => onLog ? createElement("button", {
    "data-testid": "footer-log", onClick: onLog,
  }, "Log a price") : null,
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  Element.prototype.scrollIntoView = vi.fn();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/map");
  account.user = null;
  account.handle = null;
  missions.current = null;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function render(overrides: Partial<Props> = {}) {
  await act(async () => root.render(createElement(VenueInspector, { ...props, ...overrides })));
}
async function click(selector: string) {
  const button = host.querySelector<HTMLButtonElement>(selector);
  expect(button, selector).not.toBeNull();
  await act(async () => button!.click());
}

const gate = () => host.querySelector("#venuePriceSignInTitle");
const footer = () => host.querySelector('[data-testid="footer-log"]');
const form = () => host.querySelector('[data-testid="price-form"]');

describe("the inspector shares its footer with the price composer", () => {
  it.each([
    '.presenceHere button', '.saveToListToggle', '.wantedSaveBtn',
  ])("reclaims a repeated signed-out request from %s", async (otherPrompt) => {
    await render();
    await click('[data-testid="footer-log"]');
    expect(gate()).not.toBeNull();
    expect(footer()).toBeNull();
    await click(otherPrompt);
    expect(gate()).toBeNull();
    await click("#venueTab-story");
    await click('[data-testid="footer-log"]');
    expect(gate()).not.toBeNull();
    expect(host.querySelector("#venuePanel-overview")?.hasAttribute("hidden")).toBe(false);
    expect(footer()).toBeNull();
    expect(host.querySelector(".saveToList")).toBeNull();
    expect(host.textContent).not.toContain("Claim a handle to check in.");
    expect(host.textContent).not.toContain("Sign in to save for a night.");
  });

  it("hides the footer while a mission opens and completes the composer", async () => {
    account.user = { id: "signed-in" };
    account.handle = "mia";
    missions.current = { venueId: venue.id, reason: "missing" };
    await render();
    expect(form()).not.toBeNull();
    expect(footer()).toBeNull();
    await click('[data-testid="price-form"]');
    expect(missions.current).toBeNull();
    expect(form()).not.toBeNull();
    expect(footer()).toBeNull();
    await render({ venue: { ...venue, id: "another-pub" } });
    expect(form()).toBeNull();
    expect(footer()).not.toBeNull();
  });

  it.each(["request", "mission", "receipt"])("restores price entry after session loss from %s", async (entry) => {
    account.user = { id: "signed-in" };
    account.handle = "mia";
    if (entry !== "request") missions.current = { venueId: venue.id, reason: "missing" };
    await render();
    if (entry === "request") await click('[data-testid="footer-log"]');
    if (entry === "receipt") await click('[data-testid="price-form"]');
    expect(form()).not.toBeNull();
    expect(footer()).toBeNull();

    account.user = null;
    account.handle = null;
    await render();
    expect(form()).toBeNull();
    expect(gate()).toBeNull();
    expect(footer()).not.toBeNull();
    await click('[data-testid="footer-log"]');
    expect(gate()).not.toBeNull();
    expect(footer()).toBeNull();
  });

  it("opens the signed-in form and keeps the footer available outside Overview", async () => {
    account.user = { id: "signed-in" };
    account.handle = "mia";
    await render();
    await click('[data-testid="footer-log"]');
    expect(form()).not.toBeNull();
    expect(footer()).toBeNull();
    await click("#venueTab-story");
    expect(footer()).not.toBeNull();
    await click('[data-testid="footer-log"]');
    expect(form()?.closest("[hidden]")).toBeNull();
    expect(footer()).toBeNull();
    await click("#venueTab-pints");
    expect(footer()).toBeNull();
  });
});
