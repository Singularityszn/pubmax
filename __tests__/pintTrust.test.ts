// THE ONE TRUST STATE, read the same way everywhere (captain's cut 5 Sept 2026,
// Fable51Fix section 1).
//
// Three things are pinned. (1) `pintTrustFor` is the composition of the four
// drop lanes in lib/venues.ts, in order, and every state is a READING at
// `now`: an expired confirmation drops back with nothing written. (2) The
// projection into a `VenueSignal` gives each state exactly the reach the
// paint table says: authority paints the band and the figure, a mark paints
// the badge, unchecked and none paint nothing. (3) The regression that may
// never return: "No price yet" and "No beer price logged here yet" while a
// visible public drop exists, on the Overview, the peek chip and the pin.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import VenueOverviewTab from "@/components/map/inspector/VenueOverviewTab";
import { pubsToGeoJSON } from "@/lib/mapGeoJson";
import type { VenueSignal } from "@/lib/venueSignal";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import { firstDropNudgeCopy } from "@/lib/firstDropNudge";
import { drinkLensEmptyVenueNote, drinkLensUnknownRowLabel } from "@/lib/mapExperienceLens";
import {
  PINT_TRUST_PIN_PAINT,
  PINT_TRUST_STATES,
  dropLaneInput,
  splitLaneInput,
  pintTrustFor,
  pintTrustSignalFields,
  type PintTrustState,
} from "@/lib/pintTrust";
import { priceStandingFor } from "@/lib/priceTier";

import { peekPriceChip } from "@/lib/pubMap";
import {
  venueBundlePrices,
  venuePriceLane,
  venueSourcedPrice,
} from "@/lib/venuePriceLane";
import {
  mergeVenueDrops,
  provisionalPintDropVenueIds,
  type SummaryDrop,
  type Venue,
} from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

vi.mock("@/components/visits/VisitReportPanel", () => ({
  default: () => createElement("div", { "data-testid": "visit-report-peek" }),
}));

vi.mock("@/components/map/useDealPrices", () => ({
  useDealPrices: (venueId: string) => ({ status: "ready", deals: [], venueId }),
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

const daysAgo = (days: number) => new Date(NOW - days * DAY_MS).toISOString();

function venue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: VENUE_ID,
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

/** The production row: public, priced, no authority key (unlinked-handle door). */
function drop(overrides: Partial<SummaryDrop> = {}): SummaryDrop {
  return {
    drink: "Lager",
    priceGbp: 4.5,
    passedDownNote: "",
    provenance: "contributor",
    createdAt: daysAgo(4),
    handle: "tester",
    ...overrides,
  };
}

function confirmation(ageDays: number) {
  return {
    confirmationId: "conf-1",
    confirmedAt: daysAgo(ageDays),
    basis: "second_reporter" as const,
    confirmingDropId: "drop-2",
  };
}

/** A pair the server confirmed `ageDays` ago; both drops are older than that. */
function confirmedPair(ageDays = 1): SummaryDrop[] {
  return [
    drop({ handle: "Anonymous", createdAt: daysAgo(ageDays + 1), confirmation: confirmation(ageDays) }),
    drop({
      handle: "second_drinker",
      authorityKey: "account-second",
      createdAt: daysAgo(ageDays + 2),
      confirmation: confirmation(ageDays),
    }),
  ];
}

/** Two independent in-window reports the browser can prove for itself. */
function corroboratedPair(): SummaryDrop[] {
  return [
    drop({ authorityKey: "account-tester" }),
    drop({ handle: "second_drinker", authorityKey: "account-second", createdAt: daysAgo(2) }),
  ];
}

/** Two in-window drinkers, one drink, two figures: the Hatton pub of 7 Sept. */
function splitPair(): SummaryDrop[] {
  return [
    drop({ priceGbp: 4.7 }),
    drop({ handle: "second_drinker", priceGbp: 4.5, createdAt: daysAgo(2) }),
  ];
}

/** A typed price with no bill (captain decision 9, 1 Nov 2026). */
function uncheckedDrop(overrides: Partial<SummaryDrop> = {}): SummaryDrop {
  return drop({ priceEvidence: "unchecked", authorityKey: "account-tester", ...overrides });
}

const FIXTURES: Record<PintTrustState, () => SummaryDrop[]> = {
  confirmed: () => confirmedPair(),
  corroborated: () => corroboratedPair(),
  disputed: splitPair,
  "logged-once": () => [drop()],
  unchecked: () => [uncheckedDrop()],
  none: () => [],
};

function communityPrices(venueId: string): CommunityPricesState {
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
    venuePriceStatus: new Map([[venueId, "ready"]]),
    submit: async () => ({ ok: true, attribution: { status: "anonymous" }, price: null }),
    submitVenueSignal: async () => ({ ok: true }),
    submitting: false,
    reportPrice: noop,
    reportedIds: new Set(),
  } as unknown as CommunityPricesState;
}

/** The Overview, wired from ONE signal projection exactly as PubMap wires it. */
function renderOverview(drops: SummaryDrop[], base: Venue = venue()): string {
  const [merged] = mergeVenueDrops([base], new Map([[VENUE_ID, drops]]), NOW);
  const signal = pintTrustSignalFields(pintTrustFor(drops, NOW));
  return renderToStaticMarkup(
    createElement(VenueOverviewTab, {
      venue: defined(merged),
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
      communityPrices: communityPrices(VENUE_ID),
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
      onOpenVisitReports: noop,
      priceEntryAllowed: false,
      priceSignInRequested: false,
      priceAuthLoading: false,
      priceFocusRequest: 0,
    }),
  );
}

/** The phone peek chip, wired from the same projection. */
function peekChip(drops: SummaryDrop[], base: Venue = venue()) {
  const [merged] = mergeVenueDrops([base], new Map([[VENUE_ID, drops]]), NOW);
  const signal = pintTrustSignalFields(pintTrustFor(drops, NOW));
  const bundle = venueBundlePrices(defined(merged));
  return peekPriceChip(
    venuePriceLane(
      defined(merged),
      signal.latestContributorPrice,
      venueSourcedPrice(defined(merged)),
      bundle,
      dropLaneInput(signal.provisionalContributorPrice, signal.provisionalContributorAt, signal.uncheckedBy),
      splitLaneInput(signal.disputedPrices, signal.disputedAt),
    ),
    bundle,
    signal.pintTrust,
  );
}

/** The pin feature, wired from the same projection. */
function pin(drops: SummaryDrop[], base: Venue = venue()) {
  const [merged] = mergeVenueDrops([base], new Map([[VENUE_ID, drops]]), NOW);
  const signal: VenueSignal = { hasPintDrops: drops.length > 0, ...pintTrustSignalFields(pintTrustFor(drops, NOW)) };
  const marks = provisionalPintDropVenueIds(new Map([[VENUE_ID, drops]]), NOW);
  return pubsToGeoJSON([defined(merged)], new Map([[VENUE_ID, signal]]), null, null, null, marks).features[0]!
    .properties as Record<string, unknown>;
}

const ABSENCES = [
  "No price yet",
  drinkLensUnknownRowLabel("beer", "ready"),
  drinkLensEmptyVenueNote("beer", "ready"),
  firstDropNudgeCopy(VENUE_ID).line,
];

describe("pintTrustFor: seven states, one order", () => {
  it.each(["pending", "uploading", "failed"] as const)("excludes a %s save from every price lane", (state) => {
    const unsaved = {
      ...uncheckedDrop({ priceGbp: 4.73 }),
      optimistic: { state, message: "Not saved", canRetry: true, uploadProgress: null, clientRequestId: "unsaved" },
    };
    expect(pintTrustFor([unsaved], NOW).state).toBe("none");
    expect(provisionalPintDropVenueIds(new Map([[VENUE_ID, [unsaved]]]), NOW).size).toBe(0);
    const observed = drop({ priceGbp: 4.73, authorityKey: "another-drinker" });
    expect(pintTrustFor([unsaved, observed], NOW).state).toBe("logged-once");
    const original = venue({ cheapestPrice: 6 });
    expect(mergeVenueDrops([original], new Map([[VENUE_ID, [unsaved, observed]]]), NOW)[0]?.cheapestPrice).toBe(6);
  });

  it.each(PINT_TRUST_STATES)("reads %s from its fixture", (state) => {
    expect(pintTrustFor(FIXTURES[state](), NOW).state).toBe(state);
  });

  it("carries the figure and the drop's own day on every priced state", () => {
    for (const state of ["confirmed", "corroborated", "logged-once", "unchecked"] as const) {
      const reading = pintTrustFor(FIXTURES[state](), NOW);
      expect(reading.priceGbp, state).toBe(4.5);
      expect(reading.drop, state).not.toBeNull();
      expect(reading.observedAtMs, state).toBe(Date.parse(reading.drop!.createdAt));
    }
    expect(pintTrustFor([], NOW)).toMatchObject({ state: "none", drop: null, priceGbp: null });
  });

  it("an old confirmation stays confirmed, and an old report stays logged once", () => {
    const reading = pintTrustFor(confirmedPair(400), NOW);
    expect(reading.state).toBe("confirmed");
    expect(priceStandingFor({ confirmed: reading.confirmedPrice }).standing).toBe("confirmed");
    expect(pintTrustFor([drop({ createdAt: daysAgo(400) })], NOW).state).toBe("logged-once");
  });

  it("a demo seed and an unpriced note read as none", () => {
    expect(pintTrustFor([drop({ provenance: "demo" })], NOW).state).toBe("none");
    expect(pintTrustFor([drop({ priceGbp: null, passedDownNote: "Grandad's local." })], NOW).state).toBe("none");
  });
});

// Captain decision 9 (1 Nov 2026): a typed price without a bill saves and shows
// as "logged by @handle, not checked" with its date. It does not colour the pin
// until a second, independent person confirms it.
describe("an unchecked price (no bill): the sheet, never the map, until a second drinker", () => {
  it("alone it never marks the pin, paints a band or prints a figure on it", () => {
    const lone = pin([uncheckedDrop()]);
    expect(lone.priceLabel).toBeUndefined();
    expect(lone.provisional).toBe(false);
    expect(lone.standing).toBeUndefined();
    // The same price WITH a bill marks the pin: that is what the bill buys.
    expect(pin([drop()]).provisional).toBe(true);
  });

  it("alone it never enters a cheapest claim: the merge leaves the pub's price as it was", () => {
    const [merged] = mergeVenueDrops([venue({ cheapestPrice: 6.2 })], new Map([[VENUE_ID, [uncheckedDrop({ priceGbp: 3.1 })]]]), NOW);
    expect(defined(merged).cheapestPrice).toBe(6.2);
    expect(defined(merged).latestContributorPrice).toBeNull();
  });

  it("two of them from ONE account are still one unchecked price", () => {
    const sameAccount = [uncheckedDrop(), uncheckedDrop({ createdAt: daysAgo(2) })];
    expect(pintTrustFor(sameAccount, NOW).state).toBe("unchecked");
    expect(pin(sameAccount).priceLabel).toBeUndefined();
  });

  it("a second independent drinker agreeing paints it, billed or not", () => {
    for (const second of [
      drop({ handle: "second_drinker", authorityKey: "account-second", createdAt: daysAgo(2) }),
      uncheckedDrop({ handle: "second_drinker", authorityKey: "account-second", createdAt: daysAgo(2) }),
    ]) {
      const pair = [uncheckedDrop(), second];
      expect(pintTrustFor(pair, NOW).state).toBe("corroborated");
      const painted = pin(pair);
      expect(painted.priceLabel).toBe("£4.50");
      expect(painted.provisional).toBe(false);
      const [merged] = mergeVenueDrops([venue({ cheapestPrice: 6.2 })], new Map([[VENUE_ID, pair]]), NOW);
      expect(defined(merged).cheapestPrice).toBe(4.5);
    }
  });
});

describe("what each state paints on the pin", () => {
  it("authority paints the band and the figure; a mark paints the badge; the rest paint nothing", () => {
    const confirmed = pin(confirmedPair());
    expect(confirmed.bucket).not.toBe(3);
    expect(confirmed.priceLabel).toBe("£4.50");
    expect(confirmed.provisional).toBe(false);

    const corroborated = pin(corroboratedPair());
    expect(corroborated.priceLabel).toBe("£4.50");
    expect(corroborated.provisional).toBe(false);

    const loggedOnce = pin([drop()]);
    expect(loggedOnce.priceLabel).toBeUndefined();
    expect(loggedOnce.provisional).toBe(true);

    const unchecked = pin([uncheckedDrop()]);
    expect(unchecked.priceLabel).toBeUndefined();
    expect(unchecked.provisional).toBe(false);

    const none = pin([]);
    expect(none.priceLabel).toBeUndefined();
    expect(none.provisional).toBe(false);
  });

  it("confirmed may lead the cheapest-pint story: the merge takes its figure", () => {
    const [merged] = mergeVenueDrops(
      [venue({ cheapestPrice: 6.2 })],
      new Map([[VENUE_ID, confirmedPair()]]),
      NOW,
    );
    expect(defined(merged).cheapestPrice).toBe(4.5);
    expect(defined(merged).latestContributorPrice).toBe(4.5);
    const [lone] = mergeVenueDrops([venue({ cheapestPrice: 6.2 })], new Map([[VENUE_ID, [drop()]]]), NOW);
    expect(defined(lone).cheapestPrice).toBe(6.2);
    expect(defined(lone).latestContributorPrice).toBeNull();
  });
});

describe("the signal projection gives each state its reach and no more", () => {
  it.each(PINT_TRUST_STATES)("%s", (state) => {
    const fields = pintTrustSignalFields(pintTrustFor(FIXTURES[state](), NOW));
    const paint = PINT_TRUST_PIN_PAINT[state];
    expect(fields.pintTrust).toBe(state);
    expect(fields.latestContributorPrice).toBe(paint === "authority" ? 4.5 : null);
    // An unchecked report sits in the lone-report slot beside a billed one, and
    // `uncheckedBy` is the only field that tells them apart.
    expect(fields.provisionalContributorPrice).toBe(
      state === "logged-once" || state === "unchecked" ? 4.5 : null,
    );
    expect(fields.uncheckedBy).toBe(state === "unchecked" ? "tester" : null);
    expect(fields.confirmedPrice === null).toBe(state !== "confirmed");
  });
});

describe("the Overview chip", () => {
  it.each(["confirmed", "corroborated", "logged-once", "unchecked"] as const)(
    "carries data-pint-trust=%s and the venue id, and words no absence",
    (state) => {
      const html = renderOverview(FIXTURES[state]());
      expect(html).toContain(`data-pint-trust="${state}"`);
      expect(html).toContain(`data-venue-id="${VENUE_ID}"`);
      expect(html).toContain("£4.50");
      for (const absence of ABSENCES) expect(html, `${state}: ${absence}`).not.toContain(absence);
    },
  );
});

describe("the phone peek chip", () => {
  it.each(["confirmed", "corroborated", "logged-once"] as const)(
    "prints the figure and carries %s",
    (state) => {
      const chip = peekChip(FIXTURES[state]());
      expect(chip).not.toBeNull();
      expect(chip!.figure).toBe("£4.50");
      expect(chip!.trust).toBe(state);
    },
  );
});

// Captain's decision: a price on record shows no staleness mark. Its plaque
// looks the same whether it was read this month, long ago or never.
describe("a price on record looks the same whatever its age", () => {
  const onRecord = (scrapedAt: string) =>
    venue({
      cheapestPrice: 4.5,
      prices: [
        {
          pub_name: "The Sir Christopher Hatton",
          beer_name: "Lager",
          price_gbp: 4.5,
          pub_url: "https://example.com/hatton",
          scraped_at_values: scrapedAt,
        },
      ] as unknown as Venue["prices"],
    });

  it("shows the recorded price at any age or without a date", () => {
    for (const date of [daysAgo(10), daysAgo(200), ""]) {
      expect(renderOverview([], onRecord(date))).toMatch(/class="[^"]*priceBadge[^"]*"[^>]*>£4\.50</);
    }
  });
});
