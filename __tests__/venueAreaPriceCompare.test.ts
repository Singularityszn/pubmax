import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import VenueOverviewTab from "@/components/map/inspector/VenueOverviewTab";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import {
  resolveCompareBorough,
  venueAreaPriceCompare,
  venueAreaPriceCompareLine,
  venueAreaPriceCompareSample,
} from "@/lib/venueAreaPriceCompare";
import { mapPaintedPint } from "@/lib/overviewDisplayablePint";
import type { CommunityPrice } from "@/lib/communityPrice";
import {
  buildLeagueTable,
  type LeagueRow,
  type PintIndexSnapshot,
} from "@/lib/pintIndex";
import { LONDON_BOROUGH_CLASSIFIER_VERSION } from "@/lib/londonBoroughPoint.mjs";
import { MIN_PRICED_VENUES, computeZonePintIndex } from "@/lib/zones";
import type { Venue } from "@/lib/venues";

const snapshot = (over: Partial<PintIndexSnapshot> = {}): PintIndexSnapshot => ({
  schemaVersion: 1,
  snapshotId: "compare-test-v1",
  status: "published",
  generatedAt: "2026-07-16T12:00:00.000Z",
  observationWindow: {
    start: "2026-07-01T00:00:00.000Z",
    end: "2026-07-15T23:59:59.000Z",
  },
  classification: {
    version: LONDON_BOROUGH_CLASSIFIER_VERSION,
    method: "point_in_polygon",
    sourceArtifact: "data/london_boroughs_simplified.json",
    licence: "OGL v3",
  },
  sources: [
    {
      id: "community-1",
      kind: "confirmed_pint_drop",
      publisher: "PUBMAXX contributor",
      sourceUrl: "https://pubmaxxing.com/evidence/1",
      licence: null,
      confirmationId: "drop-confirmation-1",
      reviewState: "confirmed",
    },
  ],
  observations: [
    {
      venueId: "a",
      pubName: "Cheap A",
      boroughCode: "camden",
      boroughName: "Camden",
      pricePence: 580,
      observedAt: "2026-07-10T12:00:00.000Z",
      sourceId: "community-1",
    },
    {
      venueId: "b",
      pubName: "Cheap B",
      boroughCode: "camden",
      boroughName: "Camden",
      pricePence: 640,
      observedAt: "2026-07-11T12:00:00.000Z",
      sourceId: "community-1",
    },
  ],
  excluded: [],
  ...over,
});

function leagueForCamden(): LeagueRow[] {
  return buildLeagueTable(snapshot());
}

describe("venueAreaPriceCompare helper", () => {
  it("names the borough figure when the pint is not about average", () => {
    const result = venueAreaPriceCompare({
      priceGbp: 5.4,
      primaryBorough: "Camden",
      leagueRows: leagueForCamden(),
    });
    // Camden average from 580 + 640 pence → £6.10
    expect(result).toMatchObject({
      kind: "borough",
      areaLabel: "Camden",
      areaGbp: 6.1,
      priceGbp: 5.4,
    });
    expect(result?.line).toBe("£5.40 here. Camden average £6.10.");
  });

  it("reads an exact 30p gap above the patch as about average despite float drift", () => {
    // 6.4 - 6.1 is 0.3000000000000007 in floating point.
    const line = venueAreaPriceCompareLine({
      priceGbp: 6.4,
      primaryBorough: "Camden",
      leagueRows: leagueForCamden(),
    });
    expect(line).toBe("About average for Camden.");
  });

  describe("the sample that holds a coming line's room", () => {
    const zoneIndex = computeZonePintIndex(
      Array.from({ length: MIN_PRICED_VENUES }, () => ({
        zone: 2,
        cheapestPrice: 6.1,
        kind: "pub" as const,
      })),
    );
    const finalZoneLine = (priceGbp: number) =>
      venueAreaPriceCompareLine({ priceGbp, primaryBorough: "Camden", leagueRows: [], zone: 2, zoneIndex });

    it("is the final zone line with every digit masked, so it wraps as the line will", () => {
      for (const priceGbp of [5.4, 6.2, 11.85]) {
        const sample = venueAreaPriceCompareSample({
          priceGbp,
          primaryBorough: "Camden",
          leagueRows: null,
          zone: 2,
          zoneIndex,
        });
        const final = finalZoneLine(priceGbp)!;
        expect(sample).toHaveLength(final.length);
        expect(sample).toBe(final.replace(/\d/g, "0"));
        expect(sample).not.toMatch(/[1-9]/);
      }
    });
  });

  it("stays silent without a displayable pint", () => {
    expect(
      venueAreaPriceCompareLine({
        priceGbp: null,
        primaryBorough: "Camden",
        leagueRows: leagueForCamden(),
      }),
    ).toBeNull();
    expect(
      venueAreaPriceCompareLine({
        priceGbp: 0,
        primaryBorough: "Camden",
        leagueRows: leagueForCamden(),
      }),
    ).toBeNull();
  });

  it("never invents a borough average from a neighbourhood label", () => {
    expect(resolveCompareBorough("Soho")).toBeNull();
    expect(resolveCompareBorough("Camden")).toBe("Camden");
    expect(
      venueAreaPriceCompareLine({
        priceGbp: 5.4,
        primaryBorough: "Soho",
        leagueRows: leagueForCamden(),
      }),
    ).toBeNull();
  });
});

describe("mapPaintedPint", () => {
  const NOW = 1_700_000_000_000;

  function beerRow(
    over: Partial<CommunityPrice> & Pick<CommunityPrice, "priceGbp" | "submittedAt">,
  ): CommunityPrice {
    return {
      venueId: "venue-compare",
      drinkCategory: "beer",
      source: "community",
      corroborations: 1,
      ...over,
    };
  }

  it("leaves out a community pint that is only sheet-visible", () => {
    const price = mapPaintedPint({
      latestContributorPrice: null,
      communityRows: [
        beerRow({
          priceGbp: 6.2,
          submittedAt: NOW - 60_000,
          corroborations: 1,
        }),
      ],
      now: NOW,
    });
    expect(price).toBeNull();
  });

  it("lets a newer pint drop outrank corroborated community", () => {
    const dropAt = NOW - 30_000;
    const price = mapPaintedPint({
      latestContributorPrice: 5.9,
      latestPintDropAt: dropAt,
      communityRows: [
        beerRow({
          priceGbp: 6.2,
          submittedAt: NOW - 120_000,
          corroborations: 2,
        }),
      ],
      now: NOW,
    });
    expect(price?.priceGbp).toBe(5.9);
  });
});

describe("VenueOverviewTab area-price compare mount", () => {
  const noop = () => {};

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
      submit: async () => ({
        ok: true,
        attribution: { status: "anonymous" },
        price: null,
        pintTrust: null,
        confirmationOutcome: null,
      }),
      submitVenueSignal: async () => ({ ok: true }),
      submitting: false,
      reportPrice: noop,
      reportedIds: new Set(),
    };
  }

  function baseVenue(over: Partial<Venue> = {}): Venue {
    return {
      id: "venue-compare",
      name: "The Compare Arms",
      address: "1 Test Street",
      latitude: 51.5,
      longitude: -0.12,
      primaryBorough: "Camden",
      visibleBoroughs: ["Camden"],
      prices: [],
      cheapestPrice: 5.4,
      cheapestPint: "Lager",
      averagePrice: 5.4,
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
      zone: 2,
      ...over,
    };
  }

  function renderOverview(
    venue: Venue,
    zoneIndex: ReturnType<typeof computeZonePintIndex> | null = null,
    experienceLens: "all" | "no-alcohol" = "all",
  ): string {
    return renderToStaticMarkup(
      createElement(VenueOverviewTab, {
        venue,
        tab: "overview",
        onOpenVisitReports: () => {},
        cityId: "london",
        latestContributorPrice: null,
        communityPrices: communityPrices(venue.id),
        experienceLens,
        presenceState: "idle",
        markPresenceHere: noop,
        leavePresenceHere: () => {},
        userLocation: null,
        locationRequestStatus: "idle",
        onRequestLocation: noop,
        onClearLocation: noop,
        onLogTonightPrice: noop,
        priceEntryAllowed: false,
        priceSignInRequested: false,
        priceAuthLoading: false,
        priceFocusRequest: 0,
        zoneIndex,
      }),
    );
  }

  it("points the dial at the headline pint, not a cheaper pint on record", () => {
    const listed = { priceGbp: 4.19, sourceUrl: "https://example.com/menu", observedAt: "2026-11-11", drinkLabel: "Guinness", servingSize: "Pint" };
    const html = renderOverview({ ...baseVenue({ cheapestPrice: 2.9 }), bundlePrices: { listed } } as Venue);
    const dial = html.match(/class="venuePintNeedleDial"[^>]*aria-label="([^"]*)"/)?.[1];
    expect(dial).toMatch(/^£4\.19 /);
  });
});
