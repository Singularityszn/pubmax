// The area root page, /area/{slug}: the cheapest listed pints in one London
// Night Area (SEO audit #2126, finding 17; captain, 30 Oct 2026). It publishes
// when the area holds PRICED_LANDING_PUBLICATION_FLOORS.area priced pubs, and
// on that floor alone: a price list is not a route, so no route-readiness
// review gates it. Everything else follows the governed landing contract in
// docs/specs/governed-priced-landings/PRODUCT.md: rows come from the exact
// price row that owns them, one pub counts once at its cheapest row, and an
// area below the floor has no page.

import { LONDON_BOROUGHS, slugifyBorough } from "@/lib/boroughs";
import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { comparePriceRows } from "@/lib/drinkBrandLanding";
import { legacyPintPriceObservedAt, namedLegacyPintPriceSource, oldestPintRead } from "@/lib/drinks";
import { newestVenuePints } from "@/lib/newestBeerPrice";
import { getNightAreasForCity, type NightArea, type NightAreaSlug } from "@/lib/nightAreas";
import {
  assignVenueToNightArea,
  publishablePricedRows,
  qualifyAreaCandidate,
  type PricedLandingCandidate,
  type PricedLandingRow,
} from "@/lib/pricedLanding";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { median } from "@/lib/zones";
import type { Venue, VenuePrice } from "@/lib/venues";

export type AreaLanding = {
  areaSlug: NightAreaSlug;
  areaName: string;
  transportAnchors: readonly string[];
  /** The oldest read among the rows the page prints; null when any of them records none. */
  collectedAt: string | null;
  totalPricedVenues: number;
  /** The median cheapest pint across every priced pub in the area, not only the printed rows. */
  medianGbp: number | null;
  rows: [PricedLandingRow, ...PricedLandingRow[]];
};

// The beer pages' order, so a pub with two pints at one price prints the same
// row whatever order the dataset holds them in.
function cheapestPintRow(venue: Venue): VenuePrice | null {
  const priced = newestVenuePints(venue.prices, venue.kind, Date.now()).filter(
    (row) => typeof row.price_gbp === "number" && Number.isFinite(row.price_gbp) && row.price_gbp > 0,
  );
  return priced.sort(comparePriceRows)[0] ?? null;
}

// The listed pint that the landing seam gave this pub, as its pub page prints it.
function bundlePintCandidate(venue: Venue): PricedLandingCandidate | null {
  const [, url, observedAt] = venue.fairPint ?? [];
  const priceGbp = comparableVenuePint(venue, null, false);
  if (priceGbp === null || typeof url !== "string") return null;
  return {
    venueId: venue.id,
    venueName: venue.name,
    borough: venue.primaryBorough,
    pintName: venue.cheapestPint,
    priceGbp,
    publisher: venue.priceSource ? { label: venue.priceSource, url } : null,
    observedAt: typeof observedAt === "string" ? observedAt : null,
    latitude: venue.latitude,
    longitude: venue.longitude,
  };
}

/** One pub's candidate row for the area page: its own cheapest listed pint. */
export function areaCandidateForVenue(venue: Venue): PricedLandingCandidate | null {
  if (!isPublicRankablePub(venue)) return null;
  if (venue.bundlePint) return bundlePintCandidate(venue);
  const row = cheapestPintRow(venue);
  if (!row || typeof row.price_gbp !== "number") return null;
  return {
    venueId: venue.id,
    venueName: venue.name,
    borough: venue.primaryBorough,
    pintName: row.pint_name,
    priceGbp: row.price_gbp,
    publisher: namedLegacyPintPriceSource(row),
    observedAt: legacyPintPriceObservedAt(row),
    latitude: venue.latitude,
    longitude: venue.longitude,
  };
}

function landingFor(area: NightArea, venues: readonly Venue[]): AreaLanding | null {
  const candidates = venues.flatMap((venue) => {
    if (assignVenueToNightArea(venue)?.slug !== area.slug) return [];
    const candidate = areaCandidateForVenue(venue);
    return candidate ? [qualifyAreaCandidate(candidate, venue, area)] : [];
  });
  const published = publishablePricedRows("area", candidates);
  if (!published) return null;
  return {
    areaSlug: area.slug,
    areaName: area.name,
    transportAnchors: area.transportAnchors,
    collectedAt: oldestPintRead(published.rows.map((row) => row.observedAt)),
    totalPricedVenues: published.totalPricedVenues,
    medianGbp: median(published.ranked.map((row) => row.priceGbp)),
    rows: published.rows,
  };
}

/** The London area page for one slug, or null when the area has no page. */
export function buildAreaLanding(slug: string, venues: readonly Venue[]): AreaLanding | null {
  const area = getNightAreasForCity("london").find((candidate) => candidate.slug === slug);
  return area ? landingFor(area, venues) : null;
}

/** Every London area page that publishes, in catalogue order. */
export function listAreaLandings(venues: readonly Venue[]): AreaLanding[] {
  return getNightAreasForCity("london").flatMap((area) => {
    const landing = landingFor(area, venues);
    return landing ? [landing] : [];
  });
}

export function areaLandingRoute(slug: string): `/area/${string}` {
  return `/area/${encodeURIComponent(slug)}`;
}

/**
 * The page an area's search ranking belongs to. An area named after a borough
 * competes with that borough's page for the same query, so it points there.
 */
export function areaCanonicalRoute(area: { areaSlug: string; areaName: string }): `/area/${string}` | `/borough/${string}` {
  const borough = LONDON_BOROUGHS.find((name) => slugifyBorough(name) === slugifyBorough(area.areaName));
  return borough ? `/borough/${slugifyBorough(borough)}` : areaLandingRoute(area.areaSlug);
}
