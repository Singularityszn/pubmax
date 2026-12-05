import { landingPriceEvidence } from "@/lib/landingPriceEvidence";
// The one real pub card on the landing page. Pure: no fs, no React.
//
// Captain decision 2026-09-03 (issue #1354): above the fold sits one real pub
// with a listed price on record. Nothing here is invented. The price is the
// venue's listed cheapest pint from the bundled dataset, and the card keeps
// that row's publisher and read day internally.
//
// Which pub: a Zone 1 pint. Among pubs that qualify (a public rankable pub
// with a comparable pint), a listed price beats one that is not listed, and a
// lager comes first. Lager means drinkSubtypeFromText of the cheapest pint
// has id "beer-lager". If any lager qualifies, the other drinks drop out. If
// none do, the other pints stay, so the hero does not go blank. The remaining
// rows sort by the lower price, then the name. `answerKicker` in
// lib/landingHero.ts owns the card's scope label. A row with no publisher page
// still yields no card. Deterministic, so the prerendered document and its
// share card agree, and derived, so a re-collected dataset moves the pick.
//
// Where: Zone 1 only (captain
// decision D1 (a), 11 Nov 2026).
// A pub takes the zone of its nearest station (lib/nearestStationZone.mjs), the
// same rule the map's zone lens uses, and the card names that station so the
// approximation is on the page. No Zone 1 pub that qualifies means no card,
// never a quiet fall back to the outer zones.

import type { Route } from "next";
import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { buildDrinkBrandLanding, DRINK_BRAND_LANDING_CATALOG } from "@/lib/drinkBrandLanding";
import { haystackMatchesBrand } from "@/lib/drinkBrands";
import { drinkSubtypeFromText } from "@/lib/drinkSubtypes";
import {
  answerEvidenceFor,
  HERO_RAIL_SIZE,
  LANDING_HERO_ZONE,
  type LandingRailRow,
} from "@/lib/landingHero";
import { nearestStationZone, type StationZone } from "@/lib/nearestStationZone.mjs";
import type { PriceStanding } from "@/lib/priceTier";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { venueAreaLabel } from "@/lib/venueDisplay";
import type { Venue } from "@/lib/venues";

/** The station a pub takes its fare zone from, as the card prints it. */
export type LandingCardStation = { name: string; zone: number };

type LandingPickOpts = {
  now?: number;
  stations: readonly StationZone[];
};

function heroStation(venue: Venue, stations: readonly StationZone[]): LandingCardStation | null {
  const nearest = nearestStationZone(venue.latitude, venue.longitude, stations);
  return nearest && nearest.zone === LANDING_HERO_ZONE ? { name: nearest.station, zone: nearest.zone } : null;
}

export type LandingPubCardData = {
  id: string;
  name: string;
  area: string;
  primaryBorough: string;
  /**
   * The nearest station and its fare zone, which is how the card knows it is
   * in Zone 1.
   */
  station: LandingCardStation;
  /** Cheapest listed pint in pounds, without a claim about today's price. */
  priceGbp: number;
  /** The pint the price is for, as the dataset names it. */
  pintName: string;
  /**
   * `/drink/<slug>` when the drink-brand landing family publishes a page for
   * that pint over its floor, else null and the name prints as plain text.
   * The same loader decides both, so the card can never link a 404.
   */
  drinkHref: Route | null;
  /** Who listed it, or null when the row names no publisher. */
  publisher: { label: string; url: string } | null;
  /** ISO day the publisher's own row was last read at its source, or null when no row records one. */
  observedOn: string | null;
  /**
   * How far to trust the figure, decided by lib/priceTier.ts and never here:
   * a listed price with a public page inside its window reads `listed`; a
   * row with no page, or one past its window, falls to `none`. A prerendered
   * document cannot know about a drinker's confirmation after the build, so
   * `confirmed` never appears on this card.
   */
  standing: PriceStanding;
  mapHref: string;
};

function pintLabel(venue: Venue): string {
  const raw = (venue.cheapestPint ?? "").trim();
  if (!raw) return "a pint";
  // Dataset pint names arrive shouted ("PRAVHA"); print them as a name.
  const cased = raw === raw.toUpperCase() ? raw.charAt(0) + raw.slice(1).toLowerCase() : raw;
  return `a pint of ${cased}`;
}

function drinkHrefFor(venue: Venue, venues: readonly Venue[]): Route | null {
  const pint = venue.cheapestPint ?? "";
  const brand = DRINK_BRAND_LANDING_CATALOG.find((candidate) => haystackMatchesBrand(pint, candidate));
  if (!brand || !buildDrinkBrandLanding(brand.id, venues)) return null;
  return `/drink/${encodeURIComponent(brand.id)}` as Route;
}

/**
 * Build the card from the priced venue index. Null when no Zone 1 venue
 * carries a comparable listed price, and the landing then renders no card
 * rather than a made-up one.
 */
export function buildLandingPubCard(
  venues: readonly Venue[],
  opts: LandingPickOpts,
): LandingPubCardData | null {
  const now = opts.now ?? Date.now();
  const ranked = venues.flatMap((venue) => {
    if (!isPublicRankablePub(venue) || comparableVenuePint(venue, null, false, now) === null) return [];
    const station = heroStation(venue, opts.stations);
    if (!station) return [];
    const evidence = answerEvidenceFor({ priceGbp: venue.cheapestPrice as number, prices: venue.prices }, now);
    return [{ venue, station, evidence }];
  });
  const listed = ranked.filter((row) => row.evidence.standing === "listed");
  const pool = preferLager(listed.length > 0 ? listed : ranked);
  pool.sort(
    (a, b) =>
      (a.venue.cheapestPrice as number) - (b.venue.cheapestPrice as number) ||
      a.venue.name.localeCompare(b.venue.name),
  );
  const selected = pool[0];
  if (!selected) return null;
  const { venue: chosen, station, evidence } = selected;

  return {
    id: chosen.id,
    name: chosen.name,
    area: venueAreaLabel(chosen),
    primaryBorough: chosen.primaryBorough,
    station,
    priceGbp: chosen.cheapestPrice as number,
    pintName: pintLabel(chosen),
    drinkHref: drinkHrefFor(chosen, venues),
    publisher: evidence.publisher,
    observedOn: evidence.observedOn,
    standing: evidence.standing,
    mapHref: venueMapUrl(chosen.id),
  };
}

function preferLager<T extends { venue: Venue }>(rows: T[]): T[] {
  const lagers = rows.filter((row) => drinkSubtypeFromText(row.venue.cheapestPint)?.id === "beer-lager");
  return lagers.length > 0 ? lagers : rows;
}

/**
 * The cheapest Zone 1 pubs with a comparable pint. The anchor stays eligible
 * when it is among them.
 */
export function buildLandingAnchorRail(
  venues: readonly Venue[],
  stations: readonly StationZone[],
): LandingRailRow[] {
  return venues
    .filter(
      (venue) =>
        isPublicRankablePub(venue) &&
        heroStation(venue, stations) !== null &&
        comparableVenuePint(venue, null, false) !== null,
    )
    .sort((a, b) => (a.cheapestPrice as number) - (b.cheapestPrice as number) || a.name.localeCompare(b.name))
    .slice(0, HERO_RAIL_SIZE)
    .map((venue) => {
      const priceGbp = venue.cheapestPrice as number;
      return {
        id: venue.id,
        name: venue.name,
        area: venueAreaLabel(venue),
        primaryBorough: venue.primaryBorough,
        priceGbp,
        evidence: landingPriceEvidence(priceGbp, venue.prices, venue),
      };
    });
}
