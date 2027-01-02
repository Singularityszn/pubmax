import "server-only";

import { canonicalBorough, slugifyBorough } from "@/lib/boroughs";
import { SEED_BOROUGH_CAMPAIGN } from "@/lib/boroughCoverageStatus";
import { readBuildPack } from "@/lib/buildPack.server";
import { loadLondonHuntPints } from "@/lib/cheapestHunt.server";
import { arrivalPubs, type ArrivalPub } from "@/lib/pintIndexArrival";
import { loadPricedPubCount, type PricedPubCountRead } from "@/lib/pricedPubCount.server";
import { regionalWindowFirstDay } from "@/lib/regionalPriceWindow";
import { loadRegionalPubPints, type RegionalPints } from "@/lib/regionalPubPints.server";
import { loadGroupedVenues } from "@/lib/venueDataset";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import type { Venue } from "@/lib/venues";

/** The Regional Pint Index reads prices from the last 30 days. */
const REGIONAL_WINDOW_DAYS = 30;

export type PintIndexFigures = {
  pricedPubs: Pick<PricedPubCountRead, "coverage" | "status">;
  arrivals: ArrivalPub[];
  /** The pubs of the seed boroughs, for the live count of drinkers' prices. */
  seedPubs: Pick<Venue, "id" | "primaryBorough">[];
  /** Null when the regional prices could not be read. */
  regions: RegionalPints[] | null;
};

const seedSlugs: ReadonlySet<string> = new Set(SEED_BOROUGH_CAMPAIGN.map(({ slug }) => slug));

async function readFigures(): Promise<PintIndexFigures> {
  const [venues, hunt, regions] = await Promise.all([loadGroupedVenues(), loadLondonHuntPints(), loadRegionalPubPints()]);
  const { coverage, status } = await loadPricedPubCount(venues);
  return {
    pricedPubs: { coverage, status },
    arrivals: arrivalPubs(venues, hunt),
    seedPubs: venues.flatMap(({ id, primaryBorough }) => {
      const name = canonicalBorough({ primaryBorough });
      return name && seedSlugs.has(slugifyBorough(name)) ? [{ id, primaryBorough }] : [];
    }),
    regions: regions && [...regions],
  };
}

/** What the Discover build ships. An incomplete read fails the build. */
export async function buildPintIndexPack(): Promise<PintIndexFigures> {
  const figures = await readFigures();
  if (figures.pricedPubs.status !== "ready" || !figures.arrivals.length || !figures.regions?.length) {
    throw new Error("pint index figures: a price read is incomplete");
  }
  return figures;
}

let shipped: Promise<PintIndexFigures | null> | undefined;

/**
 * The figures /pint-index prints beside its snapshot. The deploy ships them, because working
 * them out reads every UK price. The 30-day window and pub closures move, so they apply on each visit.
 */
export async function loadPintIndexFigures(now = Date.now()): Promise<PintIndexFigures> {
  const figures = await (shipped ??= readBuildPack<PintIndexFigures>("pint_index_figures")) ?? await readFigures();
  const firstDay = regionalWindowFirstDay(now, REGIONAL_WINDOW_DAYS);
  return {
    ...figures,
    arrivals: figures.arrivals.filter(({ id }) => !isVerifiedClosedVenue(id)),
    regions: figures.regions?.flatMap((region) => {
      const pubs = region.pubs.filter(({ id, observedOn }) => observedOn >= firstDay && !isVerifiedClosedVenue(id));
      return pubs.length ? [{ ...region, pubs }] : [];
    }) ?? null,
  };
}
