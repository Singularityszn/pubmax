import "server-only";

import { canonicalBorough } from "@/lib/boroughs";
import { pintObservationTime } from "@/lib/comparablePint.mjs";
import {
  DRINK_CATEGORY_PAGES,
  buildDrinkCategoryLanding,
  findDrinkCategoryPage,
  type DrinkCategoryLanding,
} from "@/lib/drinkCategoryLanding";
import { isPublicHttpUrl } from "@/lib/harvest/sourcePolicy";
import type { MapListedIndex } from "@/lib/nonBeerListedRead";
import { pricedLandingAddress } from "@/lib/pricedLanding";
import { loadPintPriceLandingVenues } from "@/lib/pintPriceLandingDataset.server";
import { priceConfidence } from "@/lib/priceConfidence";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import index from "@/public/data/london-nonbeer-listed.json";

const { prices }: { prices: MapListedIndex } = index;

/**
 * Every London drink page that clears its floor. A pub joins a page on the
 * terms its own page and the drink examples use: public, open, one stored
 * record, and a price that has not gone stale.
 */
export async function loadDrinkCategoryLandings(now = Date.now()): Promise<readonly DrinkCategoryLanding[]> {
  const [pubs, aliases] = await Promise.all([loadPintPriceLandingVenues(), loadVenueAliasResolver({ joined: false })]);
  if (index.version !== 2 || aliases.status !== "ready") return [];
  const venues = new Map(pubs.map((pub) => [pub.id, pub]));
  return DRINK_CATEGORY_PAGES.flatMap((page) => {
    const offers = prices[page.lane] ?? {};
    const landing = buildDrinkCategoryLanding(page, offers, (venueId, offer) => {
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
    return landing ? [landing] : [];
  });
}

export async function loadDrinkCategoryLanding(slug: string): Promise<DrinkCategoryLanding | null> {
  if (!findDrinkCategoryPage(slug)) return null;
  return (await loadDrinkCategoryLandings()).find((landing) => landing.page.slug === slug) ?? null;
}
