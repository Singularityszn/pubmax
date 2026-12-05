import "server-only";

import stationTable from "@/data/tfl_station_zones.json";

import type { LandingRailRow } from "@/lib/landingHero";
import {
  buildLandingAnchorRail,
  buildLandingPubCard,
  type LandingPubCardData,
} from "@/lib/landingPubCard";
import {
  buildLondonCollageAreaPrices,
  type LondonCollageAreaPrice,
} from "@/lib/landingLondonCollage";
import { pintPriceAverages, type PintPriceAverages } from "@/lib/pintSavings";
import { listedPriceCohort, listedPriceCohortPrices } from "@/lib/pricedPubCount";
import { getPricedVenues } from "@/lib/venuePriceIndex";

export type LandingHeroData = {
  card: LandingPubCardData | null;
  rail: LandingRailRow[];
  /**
   * The city's two mean pint prices, from the same read as the card.
   * Null below the sample floor in lib/pintSavings.ts.
   */
  averages: PintPriceAverages | null;
  /**
   * The cheapest listed pint within a short walk of each photographed patch in
   * the founder collage, from this same read. An area with no priced pub nearby
   * is absent, so its tile prints no figure.
   */
  collagePrices: Record<string, LondonCollageAreaPrice>;
};

// The landing document is prerendered (app/page.tsx, force-static), so this
// runs at build and the answer cannot change between two requests. Hold the
// promise, not the value, so concurrent first renders share one venue-index
// read.
let cached: Promise<LandingHeroData> | null = null;

export function loadLandingHeroData(): Promise<LandingHeroData> {
  cached ??= getPricedVenues()
    .then((venues) => {
      // The card and its rail are Zone 1 pubs (lib/landingPubCard.ts).
      const stations = stationTable.stations;
      const card = buildLandingPubCard(venues, { stations });
      const rail = card ? buildLandingAnchorRail(venues, stations) : [];
      // The average names its base (lib/pricedPubCount.ts): pubs in our London
      // pub list with a listed cheapest pint, the same cohort /about reads.
      const cohort = listedPriceCohort(venues);
      const averages = pintPriceAverages(listedPriceCohortPrices(cohort));
      const collagePrices = buildLondonCollageAreaPrices(venues);
      return { card, rail, averages, collagePrices };
    })
    .catch(() => {
      // A failed read renders no card rather than an invented one, and the
      // next build gets a fresh attempt.
      cached = null;
      return { card: null, rail: [], averages: null, collagePrices: {} };
    });
  return cached;
}
