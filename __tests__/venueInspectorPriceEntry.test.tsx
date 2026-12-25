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
  cityLandmarks: [], cityStoryBands: [], cityCuratedCrawls: [],
  pintDrops: {
    dropsByVenueId: new Map(), venueDropStatus: new Map(),
    setComposerOpen: noop, seedComposerPrice: noop,
  } as unknown as Props["pintDrops"],
  userLocation: null, locationRequestStatus: "idle", onRequestLocation: noop, onClearLocation: noop,

};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
  Element.prototype.scrollIntoView = vi.fn();
  window.localStorage.clear();
  window.sessionStorage.clear();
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
  await act(async () => vi.dynamicImportSettled());
}
async function click(selector: string) {
  const button = host.querySelector<HTMLButtonElement>(selector);
  expect(button, selector).not.toBeNull();
  await act(async () => button!.click());
}

describe("the inspector opens the price-first composer", () => {
  it.each([false, true])("opens from the mobile price action when signed in: %s", async (signedIn) => {
    if (signedIn) {
      account.user = { id: "signed-in" };
      account.handle = "mia";
    }
    const open = vi.fn();
    await render({ onOpenComposerForLog: open });
    await click(".venueHeroLog");
    expect(open).toHaveBeenCalledOnce();
    expect(host.querySelector("#venuePriceSignInTitle")).toBeNull();
    expect(host.querySelector("#venueTab-pints")?.getAttribute("aria-selected")).toBe("true");
  });

  it("hides the mobile price action and the plan card while composing", async () => {
    await render({ pintDrops: { ...props.pintDrops, composerOpen: true } });
    await click("#venueTab-pints");
    expect(host.querySelector(".venueHeroLog")).toBeNull();
    expect(host.querySelector(".venueActionCard")).toBeNull();
  });

  it("keeps a price mission available to a signed-in drinker", async () => {
    account.user = { id: "signed-in" };
    account.handle = "mia";
    missions.current = { venueId: venue.id, reason: "missing" };
    await render();
    expect(host.querySelector('[data-testid="price-form"]')).not.toBeNull();
    await click('[data-testid="price-form"]');
    expect(missions.current).toBeNull();
  });
});

it("returns a signed-out wine contributor to the chosen pub after sign-in", async () => {
  window.history.replaceState(null, "", "/map/bristol?drink=wine&sel=synthetic-price-entry");
  await render({ drinkLensCategory: "wine" });
  await click(".venueHeroLog");
  const field = host.querySelector<HTMLInputElement>(".vpsubInput")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "5.20");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { [...host.querySelectorAll("button")].find((button) => button.textContent === "Log it")!.click(); });
  const signIn = [...host.querySelectorAll("a")].find((link) => link.textContent === "Sign in");
  expect(new URL(signIn!.href).searchParams.get("from")).toBe("/map/bristol?sel=synthetic-price-entry&drink=wine&contribute=price");
});

it("says once that the pub's record did not load, and leaves it to the Menu tab there", async () => {
  const retryDetail = vi.fn();
  await render({ detailStatus: "unavailable", retryDetail });
  expect(host.querySelectorAll(".detailLoadNotice")).toHaveLength(1);
  await click(".detailLoadNoticeRetry");
  expect(retryDetail).toHaveBeenCalledOnce();
  await click("#venueTab-menu");
  expect(host.querySelector(".detailLoadNotice")).toBeNull();
});
