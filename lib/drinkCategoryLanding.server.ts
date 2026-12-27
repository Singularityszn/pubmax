import "server-only";

import { canonicalBorough } from "@/lib/boroughs";
import { pintObservationTime } from "@/lib/comparablePint.mjs";
import {
  DRINK_CATEGORY_PAGES,
  buildDrinkCategoryBoroughLandings,
  buildDrinkCategoryLanding,
  findDrinkCategoryPage,
  type DrinkCategoryLanding,
  type DrinkCategoryPage,
} from "@/lib/drinkCategoryLanding";
import { isPublicHttpUrl } from "@/lib/harvest/sourcePolicy";
import type { ListedPourObservation } from "@/lib/landingNonBeerEligibility";
import type { MapListedIndex } from "@/lib/nonBeerListedRead";
import { pricedLandingAddress } from "@/lib/pricedLanding";
import { loadPintPriceLandingVenues } from "@/lib/pintPriceLandingDataset.server";
import { priceConfidence } from "@/lib/priceConfidence";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import index from "@/public/data/london-nonbeer-listed.json";

const { prices }: { prices: MapListedIndex } = index;

type Build<T> = (page: DrinkCategoryPage, offers: Readonly<Record<string, ListedPourObservation>>, pubOf: Parameters<typeof buildDrinkCategoryLanding>[2]) => T;

/**
 * A pub joins a page on the terms its own page and the drink examples use:
 * public, open, one stored record, and a price that has not gone stale.
 */
async function build<T>(now: number, each: Build<T>): Promise<T[]> {
  const [pubs, aliases] = await Promise.all([loadPintPriceLandingVenues(), loadVenueAliasResolver({ joined: false })]);
  if (index.version !== 2 || aliases.status !== "ready") return [];
  const venues = new Map(pubs.map((pub) => [pub.id, pub]));
  return DRINK_CATEGORY_PAGES.map((page) => {
    const offers = prices[page.lane] ?? {};
    return each(page, offers, (venueId, offer) => {
      const pub = venues.get(venueId);
      if (!pub || !isPublicRankablePub(pub) || isVerifiedClosedVenue(venueId) || !isPublicHttpUrl(offer.sourceUrl)) return null;
      const borough = canonicalBorough(pub);
      if (!borough || aliases.canonical(venueId) !== venueId || aliases.retired(venueId) ||
          aliases.storedIds(venueId).some((id) => id !== venueId && offers[id])) return null;
      const priceObservedAt = pintObservationTime(offer.observedAt, now);
      if (priceObservedAt === null || priceConfidence({ priceObservedAt }, now).state === "stale") return null;
      const address = pricedLandingAddress(pub);
      return {
        venueName: pub.name,
        borough,
        ...(address && address.toLowerCase() !== borough.toLowerCase() ? { branchAddress: address } : {}),
        latitude: pub.latitude,
        longitude: pub.longitude,
      };
    });
  });
}

/** Every London drink page that clears its floor. */
export async function loadDrinkCategoryLandings(now = Date.now()): Promise<readonly DrinkCategoryLanding[]> {
  return (await build(now, buildDrinkCategoryLanding)).filter((landing) => landing !== null);
}

/** Every borough page for those drinks. */
export async function loadDrinkCategoryBoroughLandings(now = Date.now()): Promise<readonly DrinkCategoryLanding[]> {
  return (await build(now, buildDrinkCategoryBoroughLandings)).flat();
}

export async function loadDrinkCategoryLanding(slug: string, boroughSlug?: string): Promise<DrinkCategoryLanding | null> {
  if (!findDrinkCategoryPage(slug)) return null;
  const landings = boroughSlug === undefined ? await loadDrinkCategoryLandings() : await loadDrinkCategoryBoroughLandings();
  return landings.find((landing) => landing.page.slug === slug && landing.place?.slug === boroughSlug) ?? null;
}
