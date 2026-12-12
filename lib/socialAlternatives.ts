import type { Route } from "next";

import boundaries from "@/data/london_boroughs_simplified.json";
import { isComparablePintServing, isPintServingField } from "@/lib/comparablePint.mjs";
import { beerPintServing, effectiveBeerServing } from "@/lib/beerPintServing";
import { drinkSubtypeFromText } from "@/lib/drinkSubtypes";
import { formatDrinkTagName } from "@/lib/drinkTagName";
import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import { firstHttp } from "@/lib/httpUrl";
import type { BoroughBoundaryCollection } from "@/lib/londonBoroughClassifier";
import { boroughNameForPoint } from "@/lib/londonBoroughPoint.mjs";
import { NAMED_ROUTES, namedRouteCrawl, namedRoutePath } from "@/lib/namedRoutes";
import { isValidObservedAt } from "@/lib/priceUpdateRowShape";
import { authoritativeBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { venueMenuLookupKeys } from "@/lib/venueMenu";
import { isVerifiedClosedCuratedVenue, isVerifiedClosedPub } from "@/lib/verifiedClosedPubs";
import type { Venue } from "@/lib/venues";
import { londonDayKey } from "@/lib/londonHour";
import { legacyPintPriceObservedAt, namedLegacyPintPriceSource } from "@/lib/legacyPriceEvidence.mjs";
import { isLivePriceRow } from "@/lib/priceRowEligibility.mjs";

/** Public price facts only. No post, account, crew or viewer fields cross here. */
export type SocialAlternatives = {
  crawls: readonly { name: string; href: Route; stops: number }[];
  prices: readonly {
    venueId: string;
    name: string;
    href: Route;
    drink: string;
    serving: string;
    priceGbp: number;
    publisher: { label: string; url: string };
    observedOn: string;
  }[];
  priceRead: "ready" | "unavailable";
};

type SocialAlternativeVenue = Pick<Venue,
  "id" | "name" | "address" | "latitude" | "longitude" | "kind" | "sourceName" | "prices"
>;

function indexSocialAlternativeVenues(venues: readonly SocialAlternativeVenue[]) {
  const byKey = new Map<string, SocialAlternativeVenue | null>();
  for (const venue of venues) {
    for (const key of venueMenuLookupKeys(venue)) {
      byKey.set(key, byKey.has(key) ? null : venue);
    }
  }
  return byKey;
}

export function prepareSocialAlternatives(
  venues: readonly SocialAlternativeVenue[],
  bundleRows: readonly UkPriceBundleRow[],
) {
  const byKey = indexSocialAlternativeVenues(venues);
  return (updates: readonly DrinkPriceUpdate[] | null, now: number): SocialAlternatives =>
    projectSocialAlternatives(venues, updates, now, bundleRows, byKey);
}

/** Project attributed public London pint observations. Recency is not a cheapest-price claim. */
export function buildSocialAlternatives(
  venues: readonly SocialAlternativeVenue[],
  updates: readonly DrinkPriceUpdate[] | null,
  now = Date.now(),
  bundleRows: readonly UkPriceBundleRow[] | null = [],
): SocialAlternatives {
  return projectSocialAlternatives(venues, updates, now, bundleRows);
}

function projectSocialAlternatives(
  venues: readonly SocialAlternativeVenue[],
  updates: readonly DrinkPriceUpdate[] | null,
  now: number,
  bundleRows: readonly UkPriceBundleRow[] | null,
  indexedVenues?: ReadonlyMap<string, SocialAlternativeVenue | null>,
): SocialAlternatives {
  const crawls = NAMED_ROUTES.slice(0, 1).flatMap(({ slug }) => {
    const crawl = namedRouteCrawl(slug);
    return crawl ? [{ name: crawl.name, href: namedRoutePath(slug), stops: crawl.venueIds.length }] : [];
  });
  if (!updates || !bundleRows || venues.length === 0) return { crawls, prices: [], priceRead: "unavailable" };
  const byKey = indexedVenues ?? indexSocialAlternativeVenues(venues);
  const prices: SocialAlternatives["prices"][number][] = [];
  const seen = new Set<string>();
  const candidates = [
    ...venues.flatMap((venue) => venue.prices.flatMap((row) => {
      const observedAt = legacyPintPriceObservedAt(row, now);
      const source = namedLegacyPintPriceSource(row);
      if (!isLivePriceRow(row) || !observedAt || !source || !row.pint_name?.trim()
        || !isComparablePintServing({ measure: row.measure, cheapestPint: row.pint_name })
        || typeof row.price_gbp !== "number") return [];
      return [{
        venueKey: venue.id, category: "beer", drinkName: row.pint_name, servingSize: "pint", priceGbp: row.price_gbp,
        observedAt, publisher: source.label, sourceUrl: source.url,
      }];
    })),
    ...updates.filter((update) => update.lane === "publisher" && update.source.licence.trim()).map((update) => ({
      ...update, publisher: update.source.label, sourceUrl: update.source.url,
    })),
    ...authoritativeBundleRows(bundleRows).filter((row) => row.standing === "listed" && row.lane !== "estimate" && row.lane !== "listing-site").map((row) => ({
      venueKey: row.venueId, category: row.category, drinkName: row.drinkLabel ?? "", servingSize: row.servingSize,
      priceGbp: row.priceGbp, observedAt: row.observedAt, publisher: row.publisher ?? "", sourceUrl: row.sourceUrl,
    })),
  ];
  const observedTimes = new Map(candidates.map(({ observedAt }) => [observedAt, Date.parse(observedAt)]));
  const newest = candidates.sort((a, b) => observedTimes.get(b.observedAt)! - observedTimes.get(a.observedAt)!
    || a.venueKey.localeCompare(b.venueKey) || a.drinkName.localeCompare(b.drinkName)
    || (a.servingSize ?? "").localeCompare(b.servingSize ?? ""));
  for (const update of newest) {
    const venue = byKey.get(update.venueKey);
    const ciderPint = update.category === "other" && isPintServingField(update.servingSize)
      && drinkSubtypeFromText(update.drinkName)?.id === "beer-cider"
      && beerPintServing("beer", update.servingSize, update.drinkName);
    const serving = beerPintServing(update.category, update.servingSize, update.drinkName) || ciderPint
      ? effectiveBeerServing(update.category, update.servingSize ?? null, update.drinkName)?.trim() : null;
    const publisher = update.publisher.trim();
    const sourceUrl = firstHttp(update.sourceUrl);
    if (!venue || seen.has(venue.id) || !isPublicRankablePub(venue)
      || isVerifiedClosedCuratedVenue(venue.id) || isVerifiedClosedPub(venue.id)
      || !serving
      || !publisher || !sourceUrl || !update.drinkName.trim()
      || !Number.isFinite(update.priceGbp) || update.priceGbp <= 0 || !isValidObservedAt(update.observedAt, now)
      || !boroughNameForPoint(venue.latitude, venue.longitude, boundaries as BoroughBoundaryCollection)) continue;
    const day = /^(\d{4}-\d{2}-\d{2})(?:T|$)/.exec(update.observedAt)?.[1];
    if (!day || new Date(`${day}T12:00:00Z`).toISOString().slice(0, 10) !== day) continue;
    seen.add(venue.id);
    prices.push({
      venueId: venue.id, name: venue.name, href: venueMapUrl(venue.id),
      drink: formatDrinkTagName(update.drinkName.trim()), serving, priceGbp: update.priceGbp, publisher: { label: publisher, url: sourceUrl },
      observedOn: londonDayKey(new Date(update.observedAt)),
    });
    if (prices.length === 2) break;
  }
  return { crawls, prices, priceRead: "ready" };
}
