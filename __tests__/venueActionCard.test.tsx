// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tableAuth = vi.hoisted(() => ({
  configured: false,
  loading: false,
  user: null as { id: string; email: string } | null,
  handle: null as string | null,
}));
const tableFetch = vi.hoisted(() => vi.fn());
const tableRead = vi.hoisted(() => vi.fn<typeof fetch>());
const emailSignIn = vi.hoisted(() => vi.fn(async () => ({ status: "sent", message: "Link sent" })));
const tables = vi.hoisted(() => ({ live: true }));
const routerSearch = vi.hoisted(() => ({ value: null as string | null }));
vi.mock("@/lib/tableRequests", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/tableRequests")>(),
  get TABLE_REQUESTS_LIVE() { return tables.live; },
}));
vi.mock("@/lib/authedFetch", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/authedFetch")>(),
  authedActionFetch: tableFetch,
  authedFetch: tableRead,
}));
vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  return { ...actual, useSearchParams: () => new URLSearchParams(routerSearch.value ?? window.location.search) };
});
vi.mock("next/dynamic", async () => {
  const { createElement: create } = await import("react");
  return {
    default: () => function DynamicDialog(props: never) {
      const component = "onRefresh" in props ? TableSoonDialog : TableRequestDialog;
      return create(component as React.ComponentType<never>, props);
    },
  };
});
vi.mock("@/components/visits/VisitReportPanel", () => ({
  default: () => createElement("div", { "data-testid": "visit-report-peek" }),
}));

vi.mock("@/components/map/useDealPrices", () => ({
  useDealPrices: (venueId: string) => ({ status: "ready", deals: [], venueId }),
}));

vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({
    ...tableAuth, session: null,
    supabaseAuthState: "signed-out",
    socialProviders: { google: false, apple: false, microsoft: false },
    signInWithEmail: emailSignIn,
    cancelAuthAttempt: () => {},
    identityResolved: true, getCurrentUserId: () => tableAuth.user?.id ?? null,
  }),
}));

import VenueActionCard from "@/components/map/inspector/VenueActionCard";
import TableRequestDialog from "@/components/map/inspector/TableRequestDialog";
import TableSoonDialog from "@/components/map/inspector/TableSoonDialog";
import VenueActionSummary from "@/components/map/inspector/VenueActionSummary";
import VenueOverviewTab from "@/components/map/inspector/VenueOverviewTab";
import VenuePeekPlanDoor from "@/components/map/inspector/VenuePeekPlanDoor";
import { phoneVenuePlanDoor } from "@/lib/venuePlanDoor";
import VenuePeekPintPrice from "@/components/map/VenuePeekPintPrice";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import {
  venueActionCardWalk,
  venueActionCardWalkMinutes,
} from "@/lib/venueActionCard";
import {
  dropLaneInputsFor,
  pintTrustFor,
  pintTrustSignalFields,
  type PintTrustState,
} from "@/lib/pintTrust";
import {
  venueBundlePrices,
  venuePriceLane,
  venueSourcedPrice,
} from "@/lib/venuePriceLane";
import { mergeVenueDrops, type SummaryDrop, type Venue } from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-11-02T20:00:00.000Z");
const VENUE_ID = "venue-action-card";
const noop = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  window.history.replaceState(null, "", "/");
  routerSearch.value = null;
  tables.live = true;
  tableAuth.configured = false;
  tableAuth.loading = false;
  tableAuth.user = null;
  tableAuth.handle = null;
  vi.clearAllMocks();
  vi.useRealTimers();
});

function venue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: VENUE_ID,
    name: "The Action Arms",
    address: "1 Card Street",
    latitude: 51.52,
    longitude: -0.11,
    primaryBorough: "Camden",
    visibleBoroughs: [],
    prices: [],
    cheapestPrice: null,
    cheapestPint: "",
    averagePrice: null,
    hasStory: false,
    latestContributorPrice: null,
    latestContributorAt: null,
    amenities: {},
    website: "",
    bookingLink: "",
    imageUrl: "",
    description: "",
    dataQualityNotes: [],
    sourceDatasets: [],
    curation: {},
    kind: "pub",
    ...overrides,
  } as Venue;
}

describe("table request arrival", () => {
  let root: Root;
  let host: HTMLDivElement;
  const events = vi.fn<typeof fetch>().mockResolvedValue(new Response(null));
  beforeEach(() => {
    vi.useRealTimers();
    tableRead.mockReset().mockImplementation(async () => Response.json({ open: tables.live, requests: [] }));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", events);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  const show = async (pub = venue()) => {
    await act(async () => root.render(createElement(VenueActionCard, {
      venue: pub, currentShareFeedback: null,
    })));
  };
  const input = async (selector: string, value: string) => {
    const field = defined(document.querySelector<HTMLInputElement>(selector) ?? undefined);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const submit = async () => {
    await act(async () => defined(document.querySelector("form") ?? undefined).dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    ));
  };

  it("updates the invitation when the same pub's URL names a new time", async () => {
    window.history.replaceState(null, "", `/map?sel=${VENUE_ID}&meet=20:00`);
    await show();
    expect(host.querySelector("[data-venue-summon-arrival]")?.textContent).toBe("Meet here at 8pm.");
    window.history.replaceState(null, "", `/map?sel=${VENUE_ID}&meet=21:30`);
    await show();
    expect(host.querySelector("[data-venue-summon-arrival]")?.textContent).toBe("Meet here at 9:30pm.");
  });

  it("opens the named pub with the party prefilled, consumes the intent and does not reopen", async () => {
    tableAuth.configured = true;
    tableAuth.user = { id: "reader", email: "reader@example.test" };
    tableAuth.handle = "reader";
    window.history.replaceState(null, "", `/map?sel=${VENUE_ID}&table=8`);
    await show();
    expect(document.querySelector("select")?.value).toBe("8");
    expect(new URLSearchParams(window.location.search).has("table")).toBe(false);
    await act(async () => {
      defined(document.querySelector<HTMLButtonElement>(".tableRequestClose") ?? undefined).click();
      // The dialog closes when its history entry has gone.
      await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    });
    expect(new URLSearchParams(window.location.search).has("table")).toBe(false);
    await act(async () => root.render(null));
    await show();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it("offers the pub’s own page without sign-in until a pub joins", async () => {
    tables.live = false;
    tableAuth.configured = true;
    tableAuth.loading = true;
    window.history.replaceState(null, "", `/map?sel=${VENUE_ID}&table=8`);
    await show(venue({ bookingLink: "https://pub.example/book" }));
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("isn't taking requests here");
    expect(dialog?.querySelector("form")).toBeNull();
    const booking = defined(dialog?.querySelector("a") ?? undefined);
    expect(booking.href).toBe("https://pub.example/book");
    expect(document.querySelector(".contributionGate")).toBeNull();
    expect(new URLSearchParams(window.location.search).has("table")).toBe(false);
    booking.addEventListener("click", (event) => event.preventDefault());
    booking.click();
    expect(events.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))).toEqual([
      { venueCount: { venueId: VENUE_ID, signal: "booking" }, analyticsConsent: true },
      expect.objectContaining({ name: "booking_click", props: { tier: "direct" }, analyticsConsent: true }),
    ]);
  });

  it.each(["/map", "/map/manchester"])("keeps the table ask through email sign-in from %s", async (path) => {
    tableAuth.configured = true;
    const id = path === "/map" ? VENUE_ID : "venue-mcr-1lwo5lo";
    const returnTo = `${path}?sel=${id}&table=8`;
    window.history.replaceState(null, "", returnTo);
    await show(venue({ id }));
    await input('input[type="email"]', "reader@example.test");
    await submit();
    expect(emailSignIn).toHaveBeenCalledWith(
      "reader@example.test", `/u/you?returnTo=${encodeURIComponent(returnTo)}`,
    );
  });

  it("resumes the held ask when sign-in and handle resolve without navigation", async () => {
    tableAuth.configured = true;
    window.history.replaceState(null, "", `/map?sel=${VENUE_ID}&table=8`);
    await show();
    tableAuth.user = { id: "reader", email: "reader@example.test" };
    await show();
    expect(document.querySelector(".contributionGatePrimary")).not.toBeNull();
    tableAuth.handle = "reader";
    await show();
    expect(document.querySelector(".contributionGate")).toBeNull();
    expect(document.querySelector("select")?.value).toBe("8");
  });

  const booking = (cancelled = false) => Response.json({ open: true, requests: [{
    id: "mine", date: "2026-12-30", time: "19:30", partySize: 8,
    confirmed: !cancelled, outcome: cancelled ? "cancelled" : "accepted",
  }] });
  const showBooking = async () => {
    tableAuth.configured = true;
    tableAuth.user = { id: "reader", email: "reader@example.test" };
    tableAuth.handle = "reader";
    window.history.replaceState(null, "", `/map?sel=${VENUE_ID}&table=8`);
    tableRead.mockResolvedValueOnce(booking());
    await show();
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Confirmed");
  };
  const click = async (label: string) => {
    const button = defined([...document.querySelectorAll("button")].find(button => button.textContent === label));
    await act(async () => button.click());
  };

  it("checks an empty closed pub again and pauses a draft without discarding it", async () => {
    tableAuth.configured = true;
    tableAuth.user = { id: "reader", email: "reader@example.test" };
    tableAuth.handle = "reader";
    window.history.replaceState(null, "", `/map?sel=${VENUE_ID}&table=8`);
    const refresh = async (open: boolean) => {
      tableRead.mockResolvedValueOnce(Response.json({ open, requests: [] }));
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    };
    tableRead.mockResolvedValueOnce(Response.json({ open: false, requests: [] }));
    await show();
    await refresh(true);
    expect(tableRead).toHaveBeenCalledTimes(2);
    await input('input[autocomplete="name"]', "Sam");
    tableRead.mockResolvedValueOnce(booking());
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(document.querySelector<HTMLInputElement>('input[autocomplete="name"]')?.value).toBe("Sam");
    await refresh(false);
    expect(document.querySelector('button[type="submit"]')?.hasAttribute("disabled")).toBe(true);
    await submit();
    expect(tableFetch).not.toHaveBeenCalled();
    await refresh(true);
    expect(document.querySelector<HTMLInputElement>('input[autocomplete="name"]')?.value).toBe("Sam");
    expect(document.querySelector('button[type="submit"]')?.hasAttribute("disabled")).toBe(false);
  });

  it("follows a new request from send to confirmation in the same dialog", async () => {
    tableAuth.configured = true;
    tableAuth.user = { id: "reader", email: "reader@example.test" };
    tableAuth.handle = "reader";
    window.history.replaceState(null, "", `/map?sel=${VENUE_ID}&table=8`);
    await show();
    await input('input[autocomplete="name"]', "Sam");
    tableFetch.mockResolvedValueOnce(Response.json({ outcome: "sent" }));
    await submit();
    expect(document.querySelector('[data-table-request-outcome="sent"]')).not.toBeNull();
    tableRead.mockResolvedValueOnce(booking());
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Confirmed");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Cancel table");
  });

  it("ends a waiting list entry without reporting an ongoing confirmation as finished", async () => {
    await showBooking();
    for (const [outcome, ended, label] of [
      ["waitlisted", true, "Table time has passed"],
      ["accepted", false, "Confirmed"],
      ["accepted", true, "Table time has passed"],
    ] as const) {
      tableRead.mockResolvedValueOnce(Response.json({ open: false, requests: [{
        id: "mine", date: "2026-12-30", time: "19:30", partySize: 8, confirmed: outcome === "accepted", outcome, ended, cancellationClosed: !ended,
      }] }));
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(document.querySelector('[role="status"]')?.textContent).toBe(label);
      expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain("Cancel table");
    }
  });

  it("keeps a confirmation available while new submissions are paused", async () => {
    tables.live = false;
    await showBooking();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("Cancel table");
  });

  it("follows a decline that the pub later changes to a confirmation", async () => {
    await showBooking();
    tableRead.mockResolvedValueOnce(Response.json({ open: false, requests: [{
      id: "mine", date: "2026-12-30", time: "19:30", partySize: 8, confirmed: false, outcome: "declined",
    }] }));
    const resume = () => act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await resume();
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Declined");
    tableRead.mockResolvedValueOnce(booking());
    await resume();
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Confirmed");
  });

  it("shows the pub's cancellation after a 409 without closing the dialog", async () => {
    await showBooking();
    tableFetch.mockResolvedValueOnce(Response.json({}, { status: 409 }));
    tableRead.mockResolvedValueOnce(booking(true));
    await click("Cancel table");
    await click("Yes, cancel");
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Cancelled");
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toContain("Cancel table");
    expect(tableFetch).toHaveBeenCalledTimes(1);
  });

  it("checks an uncertain cancellation again without repeating the write or showing stale seats", async () => {
    await showBooking();
    tableFetch.mockRejectedValueOnce(new TypeError("Lost answer"));
    const read = Promise.withResolvers<Response>();
    tableRead.mockReturnValueOnce(read.promise);
    await click("Cancel table");
    await click("Yes, cancel");
    const dialog = () => document.querySelector('[role="dialog"]')?.textContent;
    expect(dialog()).not.toMatch(/Confirmed|Cancel table/);
    await act(async () => read.resolve(Response.json({}, { status: 503 })));
    expect(dialog()).not.toMatch(/Confirmed|Cancel table/);
    tableRead.mockResolvedValueOnce(booking(true));
    await click("Try again");
    expect(dialog()).toContain("Cancelled");
    expect(tableFetch).toHaveBeenCalledTimes(1);
  });

  it("refreshes an open booking on return and ignores an earlier read after a conflict", async () => {
    await showBooking();
    const old = Promise.withResolvers<Response>();
    tableRead.mockReturnValueOnce(old.promise);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(tableRead).toHaveBeenCalledTimes(2);
    tableFetch.mockResolvedValueOnce(Response.json({}, { status: 409 }));
    tableRead.mockResolvedValueOnce(booking(true));
    await click("Cancel table");
    await click("Yes, cancel");
    await act(async () => old.resolve(booking()));
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Cancelled");
  });

  it("only offers to cancel again when a fresh read still shows an active booking", async () => {
    await showBooking();
    tableFetch.mockResolvedValueOnce(Response.json({})).mockResolvedValueOnce(Response.json({ saved: true }));
    tableRead.mockResolvedValueOnce(booking());
    await click("Cancel table");
    await click("Yes, cancel");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("still active");
    await click("Cancel table");
    await click("Yes, cancel");
    expect(document.querySelector('[role="status"]')?.textContent).toBe("Cancelled");
    expect(tableFetch).toHaveBeenCalledTimes(2);
  });

  it("cannot update another guest's dialog with a late cancellation", async () => {
    await showBooking();
    const old = Promise.withResolvers<Response>();
    tableFetch.mockReturnValueOnce(old.promise);
    await click("Cancel table");
    await click("Yes, cancel");
    tableAuth.user = { id: "other", email: "other@example.test" };
    tableRead.mockResolvedValueOnce(Response.json({ open: false, requests: [] }));
    await show();
    await act(async () => old.resolve(Response.json({}, { status: 409 })));
    expect(document.querySelector('[role="dialog"]')?.textContent).not.toMatch(/Confirmed|Cancelled|Cancel table/);
    expect(tableRead).toHaveBeenCalledTimes(2);
  });

  it("reuses the attempt key after lost and retryable answers, then rotates it for an edited request", async () => {
    tableAuth.configured = true;
    tableAuth.user = { id: "reader", email: "reader@example.com" };
    tableAuth.handle = "reader";
    tableFetch
      .mockRejectedValueOnce(new TypeError("Connection lost"))
      .mockResolvedValueOnce(Response.json({ retryable: true }, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ outcome: "sent" }));
    await act(async () => root.render(createElement(TableRequestDialog, { venue: venue(), onClose: noop })));
    await input('input[autocomplete="name"]', "Sam");
    await submit();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    await submit();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    await input('input[autocomplete="name"]', "Sam's birthday");
    await submit();
    expect(document.querySelector('[data-table-request-outcome="sent"]')).not.toBeNull();
    const requests = tableFetch.mock.calls.map(([, init]) => JSON.parse(String(init.body)));
    expect(requests).toHaveLength(3);
    expect(requests[0].requestKey).toEqual(expect.any(String));
    expect(requests[0].requestKey.length).toBeGreaterThan(0);
    expect(requests[1].requestKey).toBe(requests[0].requestKey);
    expect(requests[2].requestKey).not.toBe(requests[1].requestKey);
    expect(requests[2].name).toBe("Sam's birthday");
  });
});

function daysAgo(days: number): string {
  return new Date(NOW - days * DAY_MS).toISOString();
}

function drop(overrides: Partial<SummaryDrop> = {}): SummaryDrop {
  return {
    drink: "Lager",
    priceGbp: 4.6,
    passedDownNote: "",
    provenance: "contributor",
    createdAt: daysAgo(2),
    handle: "tester",
    ...overrides,
  };
}

const DROPS: Partial<Record<PintTrustState, () => SummaryDrop[]>> = {
  "logged-once": () => [drop()],
  corroborated: () => [
    drop({ authorityKey: "key-a" }),
    drop({ handle: "second", authorityKey: "key-b", createdAt: daysAgo(3) }),
  ],
  unchecked: () => [drop({ priceEvidence: "unchecked", authorityKey: "key-a" })],
};

function communityPrices(): CommunityPricesState {
  return {
    byVenueId: new Map([[VENUE_ID, []]]),
    signalsByVenueId: new Map(),
    freshestByVenueId: new Map(),
    noAlcoholIndexStatus: "idle",
    loadNoAlcoholIndex: noop,
    loadDrinkCategoryIndex: noop,
    drinkCategoryIndexStatus: new Map(),
    provisionalBaseVenueIds: new Set(),
    loadProvisionalBaseVenues: noop,
    loadVenue: noop,
    venuePriceStatus: new Map([[VENUE_ID, "ready"]]),
    submit: async () => ({ ok: true, attribution: { status: "anonymous" }, price: null }),
    submitVenueSignal: async () => ({ ok: true }),
    submitting: false,
    reportPrice: noop,
    reportedIds: new Set(),
  } as unknown as CommunityPricesState;
}

/** The sheet as the map composes it: the action card first, then the Overview. */
function renderSheet(
  drops: SummaryDrop[],
  options: { mode?: "suggest" | "build"; builtIds?: string[]; userLocation?: { lat: number; lng: number } | null } = {},
): HTMLElement {
  const [merged] = mergeVenueDrops([venue()], new Map([[VENUE_ID, drops]]), NOW);
  const pub = defined(merged);
  const signal = pintTrustSignalFields(pintTrustFor(drops, NOW));
  const lanes = dropLaneInputsFor(signal);
  const lane = venuePriceLane(
    pub,
    signal.latestContributorPrice,
    venueSourcedPrice(pub),
    venueBundlePrices(pub),
    lanes.provisional,
    lanes.disputed,
  );
  const summary = createElement(VenueActionSummary, {
    label: `${pub.name} summary`,
    walkMinutes: venueActionCardWalkMinutes(options.userLocation ?? null, pub),
    price: createElement(VenuePeekPintPrice, {
      venueId: pub.id,
      isPub: true,
      lane,
      bundle: venueBundlePrices(pub),
      pintTrust: signal.pintTrust,
      detailLoading: false,
      priceReadStatus: "ready",
      dropReadStatus: "ready",
    }),
    planDoor: createElement(VenuePeekPlanDoor, {
      door: phoneVenuePlanDoor({
        venueId: pub.id,
        isPub: true,
        canAcceptStop1: true,
        mode: options.mode ?? "suggest",
        builtIds: options.builtIds ?? [],
      }),
      venueId: pub.id,
      venueName: pub.name,
      onAcceptStop1: () => false,
      onToggleStop: noop,
    }),
  });
  const card = createElement(VenueActionCard, {
    venue: pub,
    summary,
    onLogPrice: noop,
    currentShareFeedback: null,
  });
  const overview = createElement(VenueOverviewTab, {
    venue: pub,
    tab: "overview",
    cityId: "london",
    latestContributorPrice: signal.latestContributorPrice,
    latestPintDropAt: signal.latestContributorAt,
    confirmedPrice: signal.confirmedPrice,
    provisionalPrice: lanes.provisional,
    disputedPrice: lanes.disputed,
    communityPrices: communityPrices(),
    dropReadStatus: "ready",
    experienceLens: "all",
    drinkLensCategory: null,
    presenceState: "idle",
    markPresenceHere: noop,
    leavePresenceHere: () => {},
    userLocation: null,
    locationRequestStatus: "idle",
    onRequestLocation: noop,
    onClearLocation: noop,
    onLogTonightPrice: noop,
    onConfirmPrice: noop,
    onOpenVisitReports: noop,
    priceEntryAllowed: true,
    priceSignInRequested: false,
    priceAuthLoading: false,
    priceFocusRequest: 0,
  });
  const view = document.createElement("div");
  view.innerHTML = renderToStaticMarkup(createElement("div", { className: "mapDrawer right" }, card, overview));
  return view;
}

/** The element, or a thrown error naming what was missing. */
function present<T extends Element>(element: T | null, what: string): T {
  if (!element) throw new Error(`expected ${what} on the sheet`);
  return element;
}

function cardOf(view: HTMLElement): HTMLElement {
  return present(view.querySelector<HTMLElement>(".venueActionCard"), "the action card");
}

describe("the card prints the sheet's own price without attribution", () => {
  it.each(Object.keys(DROPS) as PintTrustState[])("for a %s pint", (state) => {
    const view = renderSheet(defined(DROPS[state])());
    const card = cardOf(view);
    const block = present(view.querySelector<HTMLElement>("#venuePanel-overview .contributorPrice"), "the price block");

    const cardFigure = card.querySelector(".priceBadge")?.textContent?.trim();
    const blockFigure = block.querySelector(".priceBadge, .trustPill")?.textContent?.trim() ?? "";
    expect(cardFigure).toBeTruthy();
    expect(blockFigure).toContain(cardFigure ?? "missing");

    expect(block.textContent).not.toMatch(/Price reported|Logged by|Listed by/);
    expect(block.querySelector(".priceBadge")?.textContent?.includes("may have changed")).toBe(false);
  });

  it("keeps unchecked prices unbanded and shows the walk when known", () => {
    const unchecked = cardOf(renderSheet(defined(DROPS.unchecked)()));
    // An unchecked figure wears no band, on the card as in the block.
    expect(unchecked.querySelector(".priceBadge")?.className).not.toMatch(/priceBand--/);

    expect(cardOf(renderSheet([])).textContent).toContain("Turn on location for walk times");
    const near = cardOf(renderSheet([], { userLocation: { lat: 51.5205, lng: -0.1105 } }));
    expect(near.querySelector(".mobileVenuePeekNearMe")?.textContent).toBe("1 min");
  });

  it("says nothing is priced rather than inventing a figure or a date", () => {
    const card = cardOf(renderSheet([]));
    expect(card.querySelector(".priceBadge")).toBeNull();
    expect(card.textContent).toContain("No price yet.");
  });
});

describe("the walk's origin", () => {
  const pub = { latitude: 51.5257, longitude: -0.0905 };
  const dot = { lat: 51.5257, lng: -0.0875 };
  const leeds = { lat: 53.8008, lng: -1.5491 };
  it("reads the position the map already shows when the reader offered none", () => {
    expect(venueActionCardWalk(null, pub, null)).toBeNull();
    expect(venueActionCardWalk(null, pub, dot)).toBe(3);
  });
  it("updates the walk as the shown position moves away from an old Near me fix", () => {
    const oldFix = { lat: 51.5357, lng: -0.0905 };
    expect(venueActionCardWalk(oldFix, pub, oldFix)).toBe(14);
    expect(venueActionCardWalk(oldFix, pub, dot)).toBe(3);
    expect(venueActionCardWalk(leeds, pub, dot)).toBe(3);
  });
});
