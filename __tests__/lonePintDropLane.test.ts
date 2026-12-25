// A lone public Pint Drop, end to end (issue #1426).
//
// Production showed the venue Overview saying "No price yet" over The Sir
// Christopher Hatton while its Drinks tab held a public £4.50 Lager logged by
// handle `tester`. Three seams kept that drop off the price area: corroboration
// needs two in-window drops, each needs a non-null authority key and that row
// has none, and `/api/venue/[id]` never merges drops at all.
//
// The fix leaves all three alone. The corroboration gate still owns pin colour,
// cheapest buckets and the Pint Index; a fifth `provisional` lane shows the
// figure the drinker logged without source, date or confirmation caveats.
//
// These cases run the pipeline in the order PubMap runs it: drops fold into the
// signal through `provisionalPriceDrop`, and the overview tab renders the lane.

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import VenueOverviewTab from "@/components/map/inspector/VenueOverviewTab";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import { firstDropNudgeCopy } from "@/lib/firstDropNudge";
import { drinkLensEmptyVenueNote, drinkLensUnknownRowLabel } from "@/lib/mapExperienceLens";
import type { DrinkCategory } from "@/lib/drinks";
import {
  confirmPintActionLabel,
  confirmPintActionName,
} from "@/lib/pintDropSecondDrinker";
import { peekPriceChip } from "@/lib/pubMap";
import {
  venuePriceLane,
  venueBundlePrices,
  venueSourcedPrice,
} from "@/lib/venuePriceLane";
import {
  corroboratedPriceDrop,
  mergeVenueDrops,
  provisionalPriceDrop,
  type SummaryDrop,
  type Venue,
} from "@/lib/venues";
import { pintTrustFor } from "@/lib/pintTrust";
import { defined } from "@/__tests__/helpers/defined";

vi.mock("@/components/visits/VisitReportPanel", () => ({
  default: () => createElement("div", { "data-testid": "visit-report-peek" }),
}));

// The freshness label reads the wall clock, so the day the sheet prints is
// pinned rather than left to drift with the run.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
});

afterEach(() => {
  vi.useRealTimers();
});

const noop = () => {};
const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-09-04T20:00:00.000Z");
const YESTERDAY = new Date(NOW - DAY_MS).toISOString();
const VENUE_ID = "venue-1vle947";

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

// The production row: a public drop by a handle with NO authority key, because
// it came through the unlinked-handle door.
function drop(overrides: Partial<SummaryDrop> = {}): SummaryDrop {
  return {
    drink: "Lager",
    priceGbp: 4.5,
    passedDownNote: "",
    provenance: "contributor",
    createdAt: YESTERDAY,
    handle: "tester",
    ...overrides,
  };
}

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

/** The whole path a selected venue takes, exactly as PubMap wires it. */
function renderSelectedVenue(
  drops: SummaryDrop[],
  base: Venue = venue(),
  drinkLensCategory: DrinkCategory | null = null,
  onConfirmPrice?: (priceGbp: number) => void,
): string {
  const [merged] = mergeVenueDrops([base], new Map([[VENUE_ID, drops]]), NOW);
  const corroborated = corroboratedPriceDrop(drops);
  const provisional = provisionalPriceDrop(drops, NOW);
  return renderToStaticMarkup(
    createElement(VenueOverviewTab, {
      venue: defined(merged),
      tab: "overview",
      cityId: "london",
      latestContributorPrice: corroborated?.priceGbp ?? null,
      provisionalPrice: provisional
        ? {
            priceGbp: provisional.priceGbp as number,
            observedAt: Date.parse(provisional.createdAt),
          }
        : null,
      communityPrices: communityPrices(VENUE_ID),
      experienceLens: "all",
      drinkLensCategory,
      presenceState: "idle",
      markPresenceHere: noop,
      leavePresenceHere: () => {},
      userLocation: null,
      locationRequestStatus: "idle",
      onRequestLocation: noop,
      onClearLocation: noop,
      onLogTonightPrice: noop,
      onConfirmPrice,
      onOpenVisitReports: noop,
      priceEntryAllowed: false,
      priceSignInRequested: false,
      priceAuthLoading: false,
      priceFocusRequest: 0,
    }),
  );
}

describe("the second drinker's door on a logged-once price", () => {
  it("offers the one action, worded over the figure the lane prints", () => {
    const html = renderSelectedVenue([drop()], venue(), null, noop);
    expect(html).toContain('data-testid="confirm-pint-cta"');
    expect(html).toContain(confirmPintActionLabel(4.5));
    expect(html).toContain(
      confirmPintActionName(4.5, "The Sir Christopher Hatton"),
    );
  });
});

describe("a lone public Pint Drop on the venue Overview", () => {
  it("prints the drinker's figure instead of the first-drop nudge", () => {
    const html = renderSelectedVenue([drop()]);
    expect(html).toContain("£4.50");
    expect(html).not.toContain(firstDropNudgeCopy(VENUE_ID).line);
  });

  it("never moves the map: the projection and the corroboration gate are untouched", () => {
    const [merged] = mergeVenueDrops([venue()], new Map([[VENUE_ID, [drop()]]]), NOW);
    expect(defined(merged).cheapestPrice).toBeNull();
    expect(defined(merged).latestContributorPrice).toBeNull();
    expect(corroboratedPriceDrop([drop()])).toBeNull();
  });
});

// The two surfaces the first cut of this lane missed (#1426 follow-up). The cases above
// render the Overview's price AREA; the reds were the block ABOVE it and the
// chip a phone shows over the sheet, and neither was rendered here.
//
// Both now ask the same `venuePriceLane`, so what a reader may be told is
// absent is decided in one place for the whole pub.

/** The exact absence wording the prices-by-drink block owns, in beer. */
const BEER_ABSENCE_NOTE = drinkLensEmptyVenueNote("regular beer", "ready");

describe("the prices-by-drink block over a lone Pint Drop", () => {
  it("words no absence anywhere in the sheet while the lane answers", () => {
    const html = renderSelectedVenue([drop()]);
    for (const absence of [
      BEER_ABSENCE_NOTE,
      "No price yet",
      drinkLensUnknownRowLabel("beer", "ready"),
      firstDropNudgeCopy(VENUE_ID).line,
    ]) {
      expect(html, absence).not.toContain(absence);
    }
  });
});

/** The peek's own lane input, exactly as PubMap builds it from the drop signal. */
function peekChipFor(drops: SummaryDrop[], base: Venue = venue()) {
  const [merged] = mergeVenueDrops([base], new Map([[VENUE_ID, drops]]), NOW);
  const provisional = provisionalPriceDrop(drops, NOW);
  const bundle = venueBundlePrices(defined(merged));
  return peekPriceChip(
    venuePriceLane(
      defined(merged),
      corroboratedPriceDrop(drops)?.priceGbp ?? null,
      venueSourcedPrice(defined(merged)),
      bundle,
      provisional
        ? {
            priceGbp: provisional.priceGbp as number,
            observedAt: Date.parse(provisional.createdAt),
          }
        : null,
    ),
    bundle,
    pintTrustFor(drops, NOW).state,
  );
}

describe("the phone peek chip over a lone Pint Drop", () => {
  it("prints the drinker's figure rather than an absence", () => {
    expect(peekChipFor([drop()])).toEqual({
      figure: "£4.50",
      priceGbp: 4.5,
      observed: true,
      trust: "logged-once",
    });
  });

  it("keeps the baseline figure for a published price", () => {
    const published = venue({
      cheapestPrice: 6.2,
      prices: [
        {
          app_price_id: "app_price_1",
          pint_name: "Pravha",
          price_gbp: 6.2,
          pub_url: "https://www.pint-prices.com/pub/the-sir-christopher-hatton",
          scraped_at_values: "2026-09-04T11:15:56Z",
        },
      ] as Venue["prices"],
    });
    expect(peekChipFor([], published)).toEqual({
      figure: "£6.20",
      priceGbp: 6.2,
      observed: true,
      trust: null,
    });
  });
});
