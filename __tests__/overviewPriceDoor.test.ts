// @vitest-environment jsdom

// THE OVERVIEW HAS ONE PRICE DOOR PER TRUST STATE (captain's rule from the
// core-loop battle test L03, 5 Sept 2026: one button system, one clear
// primary per screen).
//
// The Overview used to offer four to eight price actions on one sheet: the
// first-drop nudge and its "Or leave a Pint Drop", the prices-by-drink "Log a
// beer price", the second drinker's "Still £4.50?", the sticky bar's "Add
// price", and an always-open composer with "Log it" and its chips. Three
// things are pinned here. (1) `overviewPriceDoor` (lib/pintTrust.ts) names
// exactly one door for every state in the closed set, and the confirm door
// from #1492 stays the primary where it applies. (2) The rendered Overview
// carries exactly one `[data-price-door]` per state, and none of the retired
// doors. (3) The composer is FOLDED until the door opens it, and the door
// folds away once it has, so the two never stand on one screen.

import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import VenueOverviewTab from "@/components/map/inspector/VenueOverviewTab";
import { SheetFooterContext } from "@/components/mobile/sheetFooterContext";
import type { PricedVenue } from "@/lib/priceUpdates";
import type { VenueDropReadStatus } from "@/lib/venueDropRead";
import { useCommunityPrices, type CommunityPricesState } from "@/components/map/useCommunityPrices";
import { usePintDrops, type DropWithPhotos, type PintDropsState } from "@/components/map/usePintDrops";
import type { VenuePriceReadStatus } from "@/lib/mapExperienceLens";
import { firstDropNudgeCopy } from "@/lib/firstDropNudge";
import {
  confirmPintActionLabel,
} from "@/lib/pintDropSecondDrinker";
import { CHOOSE_PRICE_DOOR_LABEL, dropLaneInput, overviewPriceDoor, pintTrustFor, pintTrustSignalFields, splitLaneInput, type PintTrustState } from "@/lib/pintTrust";
import {
  venueBundlePrices,
  venuePriceFallbackPending,
  venuePriceLane,
  venueSourcedPrice,
  type VenueBundlePrices,
  type VenuePriceLane,
} from "@/lib/venuePriceLane";
import { mergeVenueDrops, type SummaryDrop, type Venue } from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

vi.mock("@/components/visits/VisitReportPanel", () => ({
  default: () => createElement("div", { "data-testid": "visit-report-peek" }),
}));

vi.mock("@/components/map/useDealPrices", () => ({
  useDealPrices: (venueId: string) => ({ status: "ready", deals: [], venueId }),
}));

vi.mock("@/components/auth/authContext", () => ({
  useAuth: () => ({
    user: null, session: null, loading: false, configured: false,
    handle: null, identityResolved: true, getCurrentUserId: () => null,
  }),
}));

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-09-05T20:00:00.000Z");
const VENUE_ID = "venue-1vle947";
const noop = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

function venue(overrides: Partial<Venue> & { bundlePrices?: VenueBundlePrices } = {}): Venue {
  return {
    id: VENUE_ID,
    publicPricePresence: "absent",
    name: "The Sir Christopher Hatton",
    address: "4 Leather Lane",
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
    amenities: {
      food: false,
      cocktails: false,
      beerGarden: false,
      liveSports: false,
      liveMusic: false,
      pubQuiz: false,
      darts: false,
      pool: false,
      happyHour: false,
      karaoke: false,
      nonAlcoholic: false,
    },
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

function daysAgo(days: number): string {
  return new Date(NOW - days * DAY_MS).toISOString();
}

function drop(overrides: Partial<SummaryDrop> = {}): SummaryDrop {
  return {
    drink: "Lager",
    priceGbp: 4.5,
    passedDownNote: "",
    provenance: "contributor",
    createdAt: daysAgo(1),
    handle: "tester",
    ...overrides,
  };
}

function confirmedPair(): SummaryDrop[] {
  const confirmation = {
    confirmationId: "conf-1",
    confirmedAt: daysAgo(1),
    basis: "second_reporter" as const,
    confirmingDropId: "drop-2",
  };
  return [
    drop({ id: "drop-1", authorityKey: "key-a", confirmation, createdAt: daysAgo(2) } as Partial<SummaryDrop>),
    drop({ id: "drop-2", handle: "second", authorityKey: "key-b", confirmation, createdAt: daysAgo(3) } as Partial<SummaryDrop>),
  ];
}

/** Every trust state, as drops, plus the two non-drop lanes the sheet prints. */
const FIXTURES: Record<PintTrustState, () => SummaryDrop[]> = {
  confirmed: confirmedPair,
  corroborated: () => [
    drop({ authorityKey: "key-a" }),
    drop({ handle: "second", authorityKey: "key-b", createdAt: daysAgo(2) }),
  ],
  // Two drinkers, two prices, one drink: the Hatton pub Grok read on the 08:37
  // deploy (captain 7 Sept 2026).
  disputed: () => [
    drop({ priceGbp: 4.7 }),
    drop({ handle: "second", priceGbp: 4.5, createdAt: daysAgo(2) }),
  ],
  "logged-once": () => [drop()],
  // A typed price with no bill (captain decision 9, 1 Nov 2026).
  unchecked: () => [drop({ priceEvidence: "unchecked", authorityKey: "key-a" })],
  none: () => [],
};

function communityPrices(venueId: string, readStatus: VenuePriceReadStatus = "ready"): CommunityPricesState {
  return {
    byVenueId: new Map([[venueId, []]]),
    signalsByVenueId: new Map(),
    freshestByVenueId: new Map(),
    noAlcoholIndexStatus: "idle",
    loadNoAlcoholIndex: noop,
    loadDrinkCategoryIndex: noop,
    drinkCategoryIndexStatus: new Map(),
    provisionalBaseVenueIds: new Set(),
    loadProvisionalBaseVenues: noop,
    loadVenue: noop,
    venuePriceStatus: new Map([[venueId, readStatus]]),
    submit: async () => ({ ok: true, attribution: { status: "anonymous" }, price: null }),
    submitVenueSignal: async () => ({ ok: true }),
    submitting: false,
    reportPrice: noop,
    reportedIds: new Set(),
  } as unknown as CommunityPricesState;
}

function renderOverview(
  drops: SummaryDrop[],
  base: Venue = venue(),
  options: { phonePrice?: boolean; priceFocusRequest?: number; priceSignInRequested?: boolean; withConfirm?: boolean; priceReadStatus?: VenuePriceReadStatus; dropReadStatus?: VenueDropReadStatus; communityState?: CommunityPricesState; phoneSheet?: boolean } = {},
): string {
  const [merged] = mergeVenueDrops([base], new Map([[VENUE_ID, drops]]), NOW);
  const signal = pintTrustSignalFields(pintTrustFor(drops, NOW));
  const overview = createElement(VenueOverviewTab, {
      venue: defined(merged),
      phonePrice: options.phonePrice,
      tab: "overview",
      cityId: "london",
      latestContributorPrice: signal.latestContributorPrice,
      latestPintDropAt: signal.latestContributorAt,
      confirmedPrice: signal.confirmedPrice,
      provisionalPrice: dropLaneInput(
        signal.provisionalContributorPrice,
        signal.provisionalContributorAt,
        signal.uncheckedBy,
      ),
      disputedPrice: splitLaneInput(signal.disputedPrices, signal.disputedAt),
      communityPrices: options.communityState ?? communityPrices(VENUE_ID, options.priceReadStatus),
      dropReadStatus: options.dropReadStatus,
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
      onConfirmPrice: options.withConfirm === false ? undefined : noop,
      onOpenVisitReports: noop,
      // Keyless: the account rules admit the composer, as the e2e server does.
      priceEntryAllowed: true,
      priceSignInRequested: options.priceSignInRequested ?? false,
      priceAuthLoading: false,
      priceFocusRequest: options.priceFocusRequest ?? 0,
    });
  // Inside the phone's portal sheet the footer slot is a real node; on desktop
  // there is none (components/mobile/sheetFooterContext.ts).
  return renderToStaticMarkup(
    options.phoneSheet
      ? createElement(SheetFooterContext.Provider, { value: document.createElement("div") }, overview)
      : overview,
  );
}

const doorCount = (html: string) => html.split('data-price-door="').length - 1;

describe("renewed venue price reads", () => {
  type ReadRequest = {
    path: string;
    resolve: (response: Response) => void;
    reject: (error: Error) => void;
  };
  let container: HTMLDivElement;
  let root: Root;
  let reads: ReadRequest[];
  let drops: PintDropsState;
  let prices: CommunityPricesState;
  const otherId = "venue-other";
  const estimated = () => venue({
    bundlePrices: {
      estimate: { priceGbp: 6.5, computedAt: daysAgo(1), basis: "regional_baseline:camden", sampleSize: 8 },
    },
  } as Partial<Venue>);
  const observed = (): DropWithPhotos => ({
    ...drop({ priceGbp: 4.7 }),
    id: "fresh-drop", venueId: VENUE_ID, handle: "tester", drink: "Lager",
    priceGbp: 4.7, passedDownNote: "", era: "", provenance: "contributor",
    status: "visible", createdAt: daysAgo(1), pintPhotoUrl: null, venuePhotoUrl: null,
  });

  function ReadProbe({ selectedId }: { selectedId: string }) {
    const dropState = usePintDrops();
    const priceState = useCommunityPrices();
    const { refreshVenueDrops } = dropState;
    const { loadVenue } = priceState;
    useEffect(() => {
      loadVenue(selectedId);
      return refreshVenueDrops(selectedId);
    }, [selectedId, refreshVenueDrops, loadVenue]);
    useEffect(() => {
      drops = dropState;
      prices = priceState;
    }, [dropState, priceState]);
    return null;
  }

  async function select(selectedId: string) {
    await act(async () => { root.render(createElement(ReadProbe, { selectedId })); });
  }

  function takeRead(endpoint: string, id = VENUE_ID): ReadRequest {
    const index = reads.findIndex((read) => read.path === `${endpoint}?venueId=${encodeURIComponent(id)}`);
    if (index < 0) throw new Error(`No pending ${endpoint} read for ${id}`);
    return reads.splice(index, 1)[0]!;
  }

  async function answer(read: ReadRequest, rows: DropWithPhotos[] = []) {
    await act(async () => {
      read.resolve(Response.json({ drops: rows, prices: [], signals: [] }));
    });
  }

  async function fail(read: ReadRequest, kind: "http" | "network" | "json") {
    await act(async () => {
      if (kind === "network") read.reject(new Error("offline"));
      else read.resolve(kind === "http" ? new Response(null, { status: 503 }) : new Response("{"));
    });
  }

  async function loadInitial(rows: DropWithPhotos[] = []) {
    await select(VENUE_ID);
    await answer(takeRead("/api/price-submit"));
    await answer(takeRead("/api/pint-drops"), rows);
  }

  function output(base = estimated()) {
    const rows = drops.dropsByVenueId.get(VENUE_ID) ?? [];
    const signal = drops.venueSignals.get(VENUE_ID);
    const lane = venuePriceLane(
      base, signal?.latestContributorPrice, venueSourcedPrice(base), venueBundlePrices(base),
      dropLaneInput(signal?.provisionalContributorPrice, signal?.provisionalContributorAt),
      splitLaneInput(signal?.disputedPrices, signal?.disputedAt),
    );
    return {
      pending: venuePriceFallbackPending(
        lane, prices.venuePriceStatus.get(VENUE_ID) ?? "idle", drops.venueDropStatus.get(VENUE_ID) ?? "idle",
      ),
      html: renderOverview(rows, base, {
        communityState: prices, dropReadStatus: drops.venueDropStatus.get(VENUE_ID),
      }),
    };
  }

  beforeEach(() => {
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    reads = [];
    vi.stubGlobal("fetch", vi.fn((input: string) => {
      if (!input.includes("venueId=")) return Promise.resolve(Response.json({ drops: [] }));
      return new Promise<Response>((resolve, reject) => { reads.push({ path: input, resolve, reject }); });
    }));
    container = document.createElement("div");
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    vi.unstubAllGlobals();
  });

  it.each(["http", "network", "json"] as const)("settles %s failures without losing held observations or claiming an empty pub", async (kind) => {
    await loadInitial([observed()]);
    await act(async () => { drops.refreshVenueDrops(VENUE_ID); });
    expect(output().pending).toBe(false);
    expect(output().html).toContain("£4.70");
    await fail(takeRead("/api/pint-drops"), kind);
    expect(drops.venueDropStatus.get(VENUE_ID)).toBe("unavailable");
    expect(drops.dropsByVenueId.get(VENUE_ID)).toEqual([observed()]);
    expect(output().html).toContain("£4.70");

    await act(async () => { drops.refreshVenueDrops(VENUE_ID); });
    await answer(takeRead("/api/pint-drops"));
    expect(drops.dropsByVenueId.get(VENUE_ID)).toEqual([]);
    await act(async () => { drops.refreshVenueDrops(VENUE_ID); });
    expect(output().pending).toBe(true);
    expect(output(venue()).html).toContain("Loading prices…");
    expect(output(venue()).html).not.toContain(firstDropNudgeCopy(VENUE_ID).line);
    await fail(takeRead("/api/pint-drops"), kind);
    expect(output().pending).toBe(false);
    expect(output().html).toContain("£6.50");
    expect(output(venue()).html).toContain("could not read");
    expect(output(venue()).html).not.toContain(firstDropNudgeCopy(VENUE_ID).line);
  });

  it.each(["older-first", "newer-first"] as const)("ignores superseded success and failure responses when completion is %s", async (order) => {
    await loadInitial();
    for (const outcome of ["success", "failure"] as const) {
      let cancelOlder: () => void = noop;
      await act(async () => { cancelOlder = drops.refreshVenueDrops(VENUE_ID); });
      const older = takeRead("/api/pint-drops");
      await act(async () => { drops.refreshVenueDrops(VENUE_ID); });
      const newer = takeRead("/api/pint-drops");
      const finishOlder = () => outcome === "success" ? answer(older) : fail(older, "network");
      if (order === "older-first") {
        await finishOlder();
        expect(drops.venueDropStatus.get(VENUE_ID)).toBe("idle");
        cancelOlder();
        await answer(newer, [observed()]);
      } else {
        await answer(newer, [observed()]);
        await finishOlder();
        cancelOlder();
      }
      expect(drops.venueDropStatus.get(VENUE_ID)).toBe("ready");
      expect(drops.dropsByVenueId.get(VENUE_ID)).toEqual([observed()]);
    }
  });

  it("ignores canceled and superseded reads across quick venue reselection", async () => {
    await loadInitial();
    await act(async () => { drops.refreshVenueDrops(VENUE_ID); });
    const older = takeRead("/api/pint-drops");
    await select(otherId);
    const other = takeRead("/api/pint-drops", otherId);
    await select(VENUE_ID);
    const current = takeRead("/api/pint-drops");
    await answer(older, [observed()]);
    await answer(other, [{ ...observed(), venueId: otherId }]);
    expect(drops.venueDropStatus.get(VENUE_ID)).toBe("idle");
    expect(drops.dropsByVenueId.get(VENUE_ID)).toEqual([]);
    expect(drops.dropsByVenueId.get(otherId)).toBeUndefined();
    await answer(current, [observed()]);
    expect(output().html).toContain("£4.70");
  });
});

describe("overviewPriceDoor: one door per trust state", () => {

  it("asks WHICH over a split, offering every recorded figure and naming none of them the answer", () => {
    const split: VenuePriceLane = {
      lane: "disputed",
      split: { prices: [4.5, 4.7], reporters: 2 },
      observedAt: null,
    };
    expect(overviewPriceDoor("disputed", split)).toEqual({
      kind: "choose",
      label: CHOOSE_PRICE_DOOR_LABEL,
      prices: [4.5, 4.7],
    });
    const html = renderOverview(FIXTURES.disputed());
    expect(html).toContain(CHOOSE_PRICE_DOOR_LABEL);
    expect(html).toContain('data-price-door="choose"');
    expect(html).toContain('data-price-gbp="4.50"');
    expect(html).toContain('data-price-gbp="4.70"');
    // "Still £4.70?" named one of two answers and called the other a
    // correction. It may never stand over a split again.
    expect(html).not.toContain(confirmPintActionLabel(4.7));
    expect(html).not.toContain(confirmPintActionLabel(4.5));
  });

  it("words the confirm door over the lane's own figure (the #1492 door, kept as the primary)", () => {
    const provisional: VenuePriceLane = { lane: "provisional", provisionalPrice: 4.5, observedAt: null };
    expect(overviewPriceDoor("logged-once", provisional)).toEqual({
      kind: "confirm",
      label: confirmPintActionLabel(4.5),
      priceGbp: 4.5,
    });
  });

  it("offers no door over an anchor lane, because a cocktail or a course is not a pint", () => {
    expect(
      overviewPriceDoor(null, { lane: "anchor", anchorLabel: "Negroni", cheapestPrice: 11 }),
    ).toBeNull();
  });
});

describe("the rendered Overview carries exactly one price door", () => {

  it("an unchecked price is offered the same confirm door, over its own figure", () => {
    // Captain decision 9: a second drinker's agreeing report is the only way a
    // typed price with no bill reaches the map, so it gets "Still £4.50?".
    const html = renderOverview(FIXTURES.unchecked());
    expect(html).toContain('data-pint-trust="unchecked"');
    expect(html).toContain('data-price-door="confirm"');
    expect(html).toContain(confirmPintActionLabel(4.5));
  });
});

describe("the composer is folded until the door opens it", () => {

  it("the door opens the form and folds away, so the form is then the one price action", () => {
    const html = renderOverview([], venue(), { priceFocusRequest: 1 });
    expect(html).toContain("venuePriceSubmit");
    expect(html).toContain(">Log it<");
    expect(doorCount(html)).toBe(0);
  });
});

describe("price precedence in the rendered Overview", () => {
  const sourced = {
    provenance: "sourced" as const, sourceLabel: "pub.example",
    sourceUrl: "https://pub.example/prices", observedAt: daysAgo(1),
  };
  const listed = { priceGbp: 6, sourceUrl: "https://pub.example/menu", observedAt: daysAgo(1), publisher: "Pub menu" };
  const estimate = { priceGbp: 6.5, computedAt: daysAgo(1), basis: "regional_baseline:camden", sampleSize: 8 };
  const sourcedVenue = (): PricedVenue => ({
    ...venue({ cheapestPrice: 6.2, bundlePrices: { listed, estimate } } as Partial<Venue>),
    sourcedPrice: sourced,
  });

  it.each([
    { name: "anchor", base: venue({ kind: "restaurant", anchorLabel: "Negroni", cheapestPrice: 11, anchorSourceUrl: "https://anchor.example/menu", anchorObservedAt: daysAgo(1) }), drops: [], figure: "£11.00", caption: "", door: null, source: null },
    { name: "contributor over sourced, listed and baseline", base: sourcedVenue(), drops: confirmedPair(), figure: "£4.50", caption: "", door: "log", source: null },
    { name: "sourced over listed, provisional and baseline", base: sourcedVenue(), drops: [drop()], figure: "£6.20A drinker logged £4.50.", caption: "", door: "confirm", source: sourced.sourceUrl },
    { name: "listed over provisional and baseline", base: venue({ cheapestPrice: 6.2, bundlePrices: { listed, estimate } } as Partial<Venue>), drops: [drop()], figure: "£6.00A drinker logged £4.50.", caption: "", door: "confirm", source: listed.sourceUrl },
    { name: "baseline over provisional", base: venue({ cheapestPrice: 6.2 }), drops: [drop()], figure: "£6.20A drinker logged £4.50.", caption: "", door: "confirm", source: null },
    { name: "baseline over disputed", base: venue({ cheapestPrice: 6.2 }), drops: FIXTURES.disputed(), figure: "£6.20Drinkers logged £4.50 and £4.70.", caption: "", door: "choose", source: null },
    { name: "baseline over estimate", base: venue({ cheapestPrice: 6.2, priceSource: "Guinndex", priceObservedAt: daysAgo(1), bundlePrices: { estimate } } as Partial<Venue>), drops: [], figure: "£6.20", caption: "", door: "log", source: null },
    { name: "baseline over an old report", base: venue({ cheapestPrice: 6.2, bundlePrices: { estimate } } as Partial<Venue>), drops: [drop({ createdAt: daysAgo(400) })], figure: "£6.20A drinker logged £4.50.", caption: "", door: "confirm", source: null },
    { name: "estimate", base: venue({ bundlePrices: { estimate } } as Partial<Venue>), drops: [], figure: "£6.50", caption: "", door: "log", source: null },
  ])("prints $name without source or date text in either layout", ({ base, drops, figure, caption, door, source }) => {
    for (const phonePrice of [true, false]) {
      const view = document.createElement("div");
      view.innerHTML = renderOverview(drops, base, { phonePrice });
      const summary = view.querySelector(".contributorPrice");
      expect(summary).not.toBeNull();
      expect(summary?.textContent).toContain(figure);
      if (caption) expect(summary?.textContent).toContain(caption);
      expect(summary?.querySelector('a.priceSourceLink, a[href="https://anchor.example/menu"], time')).toBeNull();
      expect(summary?.textContent).not.toMatch(/Listed by|Logged by|publisher|source|Guinndex|reported \d|read \d|Confirmed \d/i);
      if (source) expect(summary?.innerHTML).not.toContain(source);
      expect(view.querySelector(".firstDropNudge")).toBeNull();
      expect(summary?.textContent).not.toContain("No price");
      const visibleDoor = phonePrice && door === "log" ? null : door;
      expect(view.querySelectorAll("[data-price-door]")).toHaveLength(visibleDoor === null ? 0 : 1);
      expect(view.querySelector("[data-price-door]")?.getAttribute("data-price-door") ?? null).toBe(visibleDoor);
    }
  });
});
