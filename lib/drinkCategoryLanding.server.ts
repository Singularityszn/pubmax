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
import { namedDrinkOffer } from "@/lib/namedDrink";
import { pricedLandingAddress } from "@/lib/pricedLanding";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";
import { priceConfidence } from "@/lib/priceConfidence";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import index from "@/public/data/london-nonbeer-listed.json";

const { prices }: { prices: MapListedIndex } = index;

type NamedOffers = ReadonlyMap<string, Readonly<Record<string, ListedPourObservation>>>;
let heldNamedOffers: NamedOffers | undefined;

/**
 * The bundle ships with the build, so one pass over every pub serves each page
 * the process renders. A failed read throws, so the last good page stays up and
 * no empty pass is kept.
 */
async function loadNamedOffers(now: number): Promise<NamedOffers> {
  if (heldNamedOffers) return heldNamedOffers;
  const [pubs, bundle] = await Promise.all([loadPintPriceLandingVenuesOrThrow(), ukPriceBundleReader()]);
  if (bundle.status !== "ready") throw new Error(`drink pages: UK prices ${bundle.status}`);
  const offers = new Map(DRINK_CATEGORY_PAGES.flatMap((page) => page.named ? [[page.slug, {} as Record<string, ListedPourObservation>] as const] : []));
  for (const pub of pubs) {
    const rows = bundle.rowsFor(pub.id);
    for (const page of DRINK_CATEGORY_PAGES) {
      const offer = page.named && namedDrinkOffer(page.named, rows, now);
      if (offer) offers.get(page.slug)![pub.id] = offer;
    }
  }
  heldNamedOffers = offers;
  return offers;
}

type Build<T> = (page: DrinkCategoryPage, offers: Readonly<Record<string, ListedPourObservation>>, pubOf: Parameters<typeof buildDrinkCategoryLanding>[2]) => T;

/**
 * A pub joins a page on the terms its own page and the drink examples use:
 * public, open, one stored record, and a price that has not gone stale.
 */
async function build<T>(now: number, each: Build<T>): Promise<T[]> {
  const [pubs, aliases, namedOffers] = await Promise.all([loadPintPriceLandingVenuesOrThrow(), loadVenueAliasResolver({ joined: false }), loadNamedOffers(now)]);
  if (aliases.status !== "ready") throw new Error(`drink pages: pub ids ${aliases.status}`);
  if (index.version !== 2) return [];
  const venues = new Map(pubs.map((pub) => [pub.id, pub]));
  return DRINK_CATEGORY_PAGES.map((page) => {
    const offers = page.named ? namedOffers.get(page.slug) ?? {} : prices[page.lane] ?? {};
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
