import { currencyForVenueId, formatGbp, formatMoney, poundFigureFor } from "@/lib/formatGbp";
import { haversineKm } from "@/lib/haversine";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { Venue, VenueKind } from "@/lib/venues";
import { comparablePint } from "@/lib/comparablePint.mjs";
import { selectedVenuePintEvidence } from "@/lib/comparableVenuePint";
import type { PricedVenue } from "@/lib/priceUpdates";
import { LONGEST_SHOWN_WALK_KM, walkMinutesFromKm } from "@/lib/walkMinutes";
import { addressFromSlimSearchText } from "@/lib/slimPins";

// Pure ranking core for the "Near me now" instant answer (Cycle 3, Lane 1).
//
// The persona: a 9-to-5 Londoner leaving the office at 6pm who wants the
// cheapest good pint NEAR THEM, tonight. This module turns "my location + the
// slim venue index" into priced answer cards and a separate nearest-pub result.
// There is no map, no maplibre, and no network
// beyond the ~570 KB slim index the map already caches. Every function here is
// pure and deterministic so it unit-tests against tiny fixtures.
//
// Honesty contract (PRD §3): "quality" is NOT a made-up score. A pub qualifies
// for price ranking only when its price is a comparable, sourced and dated pint.
// The slim index has no per-venue "closed" flag, so a priced pub is the whole
// of the quality bar here; when a closed flag lands, extend `qualifies`.

// ~12 min walk ≈ 960 m. The "walkable right now" ring the persona actually
// cares about. Kept as 1 km so the arithmetic reads cleanly and a card at the
// edge still quotes ~12–13 min.
export const WALKABLE_RADIUS_KM = 1;

// When fewer than MIN_ANSWERS priced pubs sit inside the walkable ring we widen
// honestly (labelled "a bit further") rather than showing a hollow one-card
// answer or a dead end.
export const WIDENED_RADIUS_KM = 2.5;

const MIN_ANSWERS = 3;
export const MAX_ANSWERS = 5;

/**
 * The one sentence the near-me answer names itself with.
 *
 * It moves with the answer: a widened ring is not "near you", and a picked
 * borough or patch is not near the reader at all. It lives here, pure, because
 * a HOST that frames this answer (the map's near-me sheet, whose chrome prints
 * the sheet's only heading) must be able to check that its own title never
 * restates this line. Two stacked headings saying the same thing was the
 * defect; a chrome title that contradicts this line would be worse.
 */
export function nearMeAnswerHeadline(input: {
  scope: NearMeScope;
  borough?: string | null;
  patchLabel?: string | null;
  /** The map's filters were checked only on the pubs it has loaded. */
  loadedOnly?: boolean;
  /** One of those filters could not be checked, so no pub is called a match. */
  unchecked?: boolean;
}): string {
  if (input.loadedOnly) {
    const found = input.unchecked ? "pubs" : "matches";
    if (input.borough) return `Cheapest ${found} on the map in ${input.borough}`;
    if (input.patchLabel) return `Cheapest ${found} on the map around ${input.patchLabel}`;
    return input.scope === "widened" ? `Nearest ${found} on the map` : `Cheapest ${found} on the map near you`;
  }
  if (input.borough) return `Cheapest listed in ${input.borough}`;
  if (input.patchLabel) return `Cheapest listed around ${input.patchLabel}`;
  return input.scope === "widened"
    ? "Nearest priced pubs"
    : "Cheapest listed near you";
}

/** Whole walking minutes for a distance, floored at 1 so nothing reads "0 min". */
export { walkMinutesFromKm };

/** Under this, a rounded kilometre figure stops being a measurement. */
const RIGHT_HERE_MAX_KM = 0.1;

/**
 * The distance a row prints, or null when there is no fix.
 *
 * A tenth-of-a-kilometre figure runs out of resolution before the walk does:
 * anything under 100 m rounds to "0.0 km", which reads as a measured zero
 * rather than as "you are standing at it" (design judgement 2026-08-01,
 * finding 2.13). Inside that ring the row says so in words instead.
 */
export function formatNearDistance(km: number | undefined | null): string | null {
  if (typeof km !== "number" || !Number.isFinite(km) || km < 0) return null;
  if (km < RIGHT_HERE_MAX_KM) return "right here";
  return `${km.toFixed(1)} km`;
}

// The minimal venue shape the ranker needs — SlimVenue satisfies it directly,
// so the answer surface feeds the slim index straight in without a mapping pass.
export type PricedPoint = {
  id: string;
  name: string;
  sourceName?: string;
  address?: string;
  locality?: string;
  filterHints?: { searchText?: string; amenities?: { food?: boolean } };
  lat: number;
  lng: number;
  cheapestPrice: number | null;
  borough: string;
  kind?: VenueKind;
  priceSource?: string;
  priceObservedAt?: string;
  anchorLabel?: string;
  cheapestPint?: string;
  measure?: string;
  /** What the price buys, when it is one named beer and not the pub's cheapest pint. */
  pintLabel?: string;
};

export function venueToPricedPoint(venue: Venue): PricedPoint {
  const contributorSelected = venue.latestContributorPrice != null && venue.latestContributorPrice === venue.cheapestPrice;
  const sourced = (venue as Partial<PricedVenue>).sourcedPrice;
  return {
    id: venue.id,
    name: venue.name,
    address: venue.address,
    locality: venue.locality,
    lat: venue.latitude,
    lng: venue.longitude,
    cheapestPrice: venue.cheapestPrice,
    borough: venue.primaryBorough,
    kind: venue.kind,
    ...(contributorSelected ? {
      priceSource: "Corroborated Pint Drop",
      priceObservedAt: venue.latestContributorAt ?? undefined,
      cheapestPint: venue.cheapestPint,
    } : sourced ? {
      priceSource: sourced.sourceLabel,
      priceObservedAt: sourced.observedAt,
    } : {
      ...selectedVenuePintEvidence(venue),
      anchorLabel: venue.anchorLabel,
    }),
  };
}

export type NearMeCard = {
  id: string;
  name: string;
  address?: string;
  locality?: string;
  borough: string;
  lat: number;
  lng: number;
  /** Always a finite number — a card only exists for a priced pub. */
  cheapestPrice: number;
  priceSource?: string;
  priceObservedAt?: string;
  pintLabel?: string;
  /** Great-circle km from the user. Absent in borough-picker mode (no fix). */
  distanceKm?: number;
  /** Walking minutes derived from distanceKm. Absent in borough-picker mode. */
  walkMinutes?: number;
};

export type NearestPub = Pick<NearMeCard, "id" | "name" | "borough"> & {
  distanceKm: number;
  walkMinutes: number;
  /** Its listed pint, when the list that supplied it holds one. */
  priceGbp?: number;
};

/**
 * The closest public pub in the supplied list, including pubs without a price.
 * Null when every pub is farther away than the longest walk the app shows.
 * `shownIds` identifies the displayed price results. A matching name gives
 * the nearest pub a branch label without changing those results.
 */
export function nearestListedPub(
  lat: number,
  lng: number,
  venues: readonly PricedPoint[],
  shownIds: readonly string[] = [],
): NearestPub | null {
  const validLocation = (latitude: number, longitude: number) => (
    Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
    Number.isFinite(longitude) && Math.abs(longitude) <= 180
  );
  if (!validLocation(lat, lng)) return null;
  let nearest: { venue: PricedPoint; distanceKm: number } | null = null;
  for (const venue of venues) {
    if (!isPublicRankablePub(venue) || !validLocation(venue.lat, venue.lng)) continue;
    const distanceKm = haversineKm([lng, lat], [venue.lng, venue.lat]);
    if (distanceKm > LONGEST_SHOWN_WALK_KM) continue;
    if (
      nearest && (distanceKm > nearest.distanceKm ||
        (distanceKm === nearest.distanceKm && venue.id >= nearest.venue.id))
    ) continue;
    nearest = { venue, distanceKm };
  }
  if (!nearest) return null;
  const shown = new Set(shownIds);
  const beside = venues.filter((venue) => shown.has(venue.id) && venue.id !== nearest.venue.id);
  const { venue, distanceKm } = nearest;
  const label = branchLabeller([...beside, venue].map(toBranchNamed));
  const priceGbp = poundFigureFor(venue.id, comparablePint(venue));
  return {
    id: venue.id,
    name: label(toBranchNamed(venue)).name,
    borough: venue.borough,
    distanceKm,
    walkMinutes: walkMinutesFromKm(distanceKm),
    ...(priceGbp === null ? {} : { priceGbp }),
  };
}

function toBranchNamed(point: PricedPoint): BranchNamed {
  const address = point.address?.trim() || addressFromSlimSearchText(point);
  return {
    id: point.id,
    name: point.name,
    ...(address ? { address } : {}),
    ...(point.locality ? { locality: point.locality } : {}),
    borough: point.borough,
  };
}

export type NearMeScope = "walkable" | "widened" | "none";

/**
 * The same cards with no distance and no walk time. A fallback centre (the
 * reader refused or could not give a fix, so the answer came from central
 * London) is not a place the reader is standing, and "1 min · right here"
 * from it was a walk time to nowhere (battle test M06). A patch the reader
 * CHOSE keeps its walk times, because it names its own centre.
 */
export function withoutWalkTimes(cards: NearMeCard[]): NearMeCard[] {
  return cards.map((card) => {
    const rest: NearMeCard = { ...card };
    delete rest.distanceKm;
    delete rest.walkMinutes;
    return rest;
  });
}

export type NearMeAnswer = {
  cards: NearMeCard[];
  /**
   * "walkable"  — every card is inside the ~12 min ring (cheapest first).
   * "widened"   — too few priced pubs nearby; these are the nearest priced,
   *               "a bit further", up to the longest walk the app shows.
   *               The surface must say so.
   * "none"      — no priced pub anywhere in range; fall back to the borough
   *               picker rather than pretend.
   */
  scope: NearMeScope;
  /** The ring actually answered from (km) — furthest card for widened scope. */
  radiusKm: number;
  /** How many priced pubs sit inside the walkable ring (for honest copy). */
  qualifyingWithinWalk: number;
  /**
   * The nearest priced pub inside the walkable ring, whatever its price: the
   * pub a reader would walk into without the answer. With `compareFrom` it is
   * the nearest whose price is recent enough, and null when the first card's is
   * not. Null outside the "walkable" scope, where the cards are already the
   * nearest ones.
   */
  nearest: NearMeCard | null;
};

export type RankNearMeOptions = {
  minAnswers?: number;
  maxAnswers?: number;
  walkableRadiusKm?: number;
  widenedRadiusKm?: number;
  /** The first day a price can be read on and still be compared with the nearest pub's. */
  compareFrom?: string;
};

function qualifies(point: PricedPoint): boolean {
  return (
    isPublicRankablePub(point) &&
    comparablePint(point) !== null &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lng)
  );
}

type Measured = { point: PricedPoint; km: number };

function toCard(entry: Measured): NearMeCard {
  return {
    ...toCheapestCard(entry.point),
    distanceKm: entry.km,
    walkMinutes: walkMinutesFromKm(entry.km),
  };
}

type BranchNamed = Pick<NearMeCard, "id" | "name" | "address" | "locality" | "borough">;

/**
 * Names namesake pubs apart. Two pubs whose names match (ignoring case and a
 * leading "The") each gain their street, area or borough in brackets.
 */
function branchLabeller(named: Iterable<BranchNamed>): <T extends BranchNamed>(item: T) => T {
  const counts = new Map<string, number>();
  const nameKey = (name: string) => name.trim().toLowerCase().replace(/^the\s+/, "");
  for (const item of named) {
    const key = nameKey(item.name);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return (item) => {
    if ((counts.get(nameKey(item.name)) ?? 0) < 2) return item;
    const parts = item.address?.split(",").map((part) => part.trim()) ?? [];
    const street = /^\d+\w?$/.test(parts[0] ?? "") ? parts.slice(0, 2).join(" ") : parts[0];
    const branch = street || item.locality?.trim() || item.borough.trim();
    return branch ? { ...item, name: `${item.name} (${branch})` } : item;
  };
}

function nameNearMeBranches(
  cards: NearMeCard[],
  nearest: NearMeCard | null = null,
): Pick<NearMeAnswer, "cards" | "nearest"> {
  const named = new Map(cards.map((card) => [card.id, card]));
  if (nearest) named.set(nearest.id, nearest);
  const label = branchLabeller(named.values());
  return { cards: cards.map(label), nearest: nearest ? label(nearest) : null };
}

// Cheapest first, distance as the tie-break — the persona asked for "cheapest",
// and among equally cheap pubs the closer one wins.
function byPriceThenDistance(a: NearMeCard, b: NearMeCard): number {
  if (a.cheapestPrice !== b.cheapestPrice) return a.cheapestPrice - b.cheapestPrice;
  return (a.distanceKm ?? 0) - (b.distanceKm ?? 0);
}

/**
 * The instant answer: the cheapest priced pubs within a ~12 min walk, cheapest
 * first. If too few qualify nearby, widen once to the nearest priced pubs and
 * flag it. Pure and deterministic; safe on empty input.
 */
export function rankNearMe(
  lat: number,
  lng: number,
  venues: PricedPoint[],
  options: RankNearMeOptions = {},
): NearMeAnswer {
  const min = Math.max(1, Math.floor(options.minAnswers ?? MIN_ANSWERS));
  const max = Math.max(min, Math.floor(options.maxAnswers ?? MAX_ANSWERS));
  const walkRadius = Math.max(0.1, options.walkableRadiusKm ?? WALKABLE_RADIUS_KM);
  const wideRadius = Math.max(walkRadius, options.widenedRadiusKm ?? WIDENED_RADIUS_KM);

  const byDistance: Measured[] = venues
    .filter((point) => qualifies(point))
    .map((point) => ({ point, km: haversineKm([lng, lat], [point.lng, point.lat]) }))
    .sort((a, b) => a.km - b.km);

  // At a border, only compare pints in the nearest priced pub’s currency.
  const currency = byDistance[0] && currencyForVenueId(byDistance[0].point.id);
  const measured = byDistance.filter(({ point }) => currencyForVenueId(point.id) === currency);
  const walkable = measured.filter((entry) => entry.km <= walkRadius);

  // Enough cheap pints within the walk — the happy path.
  if (walkable.length >= min) {
    const cards = walkable.map(toCard).sort(byPriceThenDistance).slice(0, max);
    const recent = ({ priceObservedAt = "" }: Pick<PricedPoint, "priceObservedAt">) => !options.compareFrom || priceObservedAt.slice(0, 10) >= options.compareFrom;
    const nearest = cards[0] && recent(cards[0]) ? walkable.find(({ point }) => recent(point)) : undefined;
    return {
      ...nameNearMeBranches(cards, nearest ? toCard(nearest) : null),
      scope: "walkable",
      radiusKm: walkRadius,
      qualifyingWithinWalk: walkable.length,
    };
  }

  // Too thin nearby. Widen to the nearest priced pubs (up to max), cheapest
  // first among them, and let the surface label it honestly.
  const widened = measured.filter((entry) => entry.km <= wideRadius);
  const pool = widened.length > 0 ? widened : measured.filter((entry) => entry.km <= LONGEST_SHOWN_WALK_KM);
  if (pool.length === 0) {
    return { cards: [], scope: "none", radiusKm: wideRadius, qualifyingWithinWalk: 0, nearest: null };
  }
  const nearest = pool.slice(0, max);
  const cards = nearest.map(toCard).sort(byPriceThenDistance);
  const radiusKm = cards.reduce((furthest, card) => Math.max(furthest, card.distanceKm ?? 0), 0);
  return {
    ...nameNearMeBranches(cards),
    scope: "widened",
    radiusKm: radiusKm > 0 ? radiusKm : wideRadius,
    qualifyingWithinWalk: walkable.length,
  };
}

/** Under this gap a saving line is noise, not a reason to walk further. */
const MIN_NEAR_SAVING = 0.1;

/**
 * The saving the first answer is worth, in local currency, against the pub on the
 * reader's doorstep: "The Lamb is £1.10 a pint less than The Crown, the
 * nearest pub with a listed price (£6.20, 0.2 km)." It names both pubs, so the line
 * stands on its own above the list.
 *
 * Comparison rules:
 * (1) TWO LISTED PRICES, NEVER A GUESS. Both figures are a pub's cheapest
 *     listed pint, and the line prints the doorstep pub's own figure, so the
 *     reader can check the sum.
 * (2) PER PINT ONLY. We do not know how many pints they drink, so no total.
 * (3) SILENT WHEN THERE IS NOTHING TO SAY. No line when the nearest pub IS
 *     the answer, when it is no dearer, or when the gap is under 10p.
 *
 * Only a reader's own fix earns the line: "nearest" from a fallback centre is
 * a doorstep nobody is standing on, so callers pass `nearest` only there.
 */
export function nearSavingLine(cards: readonly NearMeCard[], nearest: NearMeCard | null): string | null {
  const top = cards[0];
  if (!top || !nearest || nearest.id === top.id) return null;
  const currency = currencyForVenueId(top.id);
  if (currency !== currencyForVenueId(nearest.id)) return null;
  const gap = Math.round((nearest.cheapestPrice - top.cheapestPrice) * 100) / 100;
  if (!(gap >= MIN_NEAR_SAVING)) return null;
  // The doorstep pub is often not one of the cards, so its price rides in the
  // line: the reader can check the sum without opening anything.
  const where = formatNearDistance(nearest.distanceKm);
  const detail = [formatMoney(nearest.cheapestPrice, currency), where].filter(Boolean).join(", ");
  return `${top.name} is ${formatMoney(gap, currency)} a pint less than ${nearest.name}, the nearest pub with a listed price (${detail}).`;
}

/**
 * The listed prices of every priced pub inside the walkable ring, in no
 * particular order. `rankNearMe` keeps only the few cheapest cards, so a count
 * of "pubs under my budget" cannot be read off them: it needs the whole ring.
 */
export function pricedWithinWalk(
  lat: number,
  lng: number,
  venues: PricedPoint[],
): number[] {
  return venues
    .filter((point) => qualifies(point))
    .filter((point) => haversineKm([lng, lat], [point.lng, point.lat]) <= WALKABLE_RADIUS_KM)
    .map((point) => point.cheapestPrice as number);
}

/**
 * Borough-picker fallback (denied/unavailable geolocation): the cheapest priced
 * pubs in a chosen borough, cheapest first. No distance — there is no user fix —
 * so cards carry price only. Borough match is case-insensitive on the slim
 * `borough` field. Pure and deterministic.
 */
export function rankBoroughCheapest(
  venues: PricedPoint[],
  borough: string,
  max: number = MAX_ANSWERS,
): NearMeCard[] {
  const target = borough.trim().toLowerCase();
  if (!target) return [];
  const take = Math.max(1, Math.floor(max));
  const cards = venues
    .filter((point) => qualifies(point) && point.borough.trim().toLowerCase() === target)
    .map(toCheapestCard)
    .sort((a, b) => a.cheapestPrice - b.cheapestPrice)
    .slice(0, take);
  return nameNearMeBranches(cards).cards;
}

export function rankCityCheapest(
  venues: PricedPoint[],
  max: number = MAX_ANSWERS,
): NearMeCard[] {
  const take = Math.max(1, Math.floor(max));
  const cards = venues
    .filter((point) => qualifies(point))
    .map(toCheapestCard)
    .sort((a, b) => a.cheapestPrice - b.cheapestPrice)
    .slice(0, take);
  return nameNearMeBranches(cards).cards;
}

function toCheapestCard(point: PricedPoint): NearMeCard {
  return {
    ...toBranchNamed(point),
    lat: point.lat,
    lng: point.lng,
    cheapestPrice: point.cheapestPrice as number,
    priceSource: point.priceSource,
    priceObservedAt: point.priceObservedAt,
    pintLabel: point.pintLabel,
  };
}

/** Boroughs (from the slim index) that actually have at least one priced pub,
 * alphabetical — so the fallback picker never offers an empty borough. */
export function boroughsWithPrices(venues: PricedPoint[]): string[] {
  const seen = new Set<string>();
  for (const point of venues) {
    if (qualifies(point) && point.borough.trim()) seen.add(point.borough.trim());
  }
  return [...seen].sort((a, b) => a.localeCompare(b));
}

// The Guinness lane (launch review B3): one line under the answer naming the
// cheapest LISTED Guinness within a 15 minute walk of the same centre the
// answer ranked from.
//
// The figure is the venue's own Guinness row, chosen the way /drink/guinness
// chooses it (lib/drinkBrandLanding.ts#drinkBrandCandidateForVenue), never a
// pint lane average and never a pour rating. The server hands the rows over
// as compact tuples (lib/nearGuinness.server.ts); this half is pure.

/** The walk the Guinness line answers inside, in whole minutes. */
const NEAR_GUINNESS_WALK_MINUTES = 15;

/** Where the Guinness line links: the governed brand page. */
export const NEAR_GUINNESS_HREF = "/drink/guinness" as const;

/**
 * One venue's listed Guinness: [venue id, price in pounds, the day the row
 * was last read as `YYYY-MM-DD`, or null when the row records no read, and
 * the publisher of that row when it names one].
 */
export type NearGuinnessPrice = readonly [
  venueId: string,
  priceGbp: number,
  observedOn: string | null,
  publisher?: string | null,
];

export type PackedNearGuinnessPrices = {
  readonly s: readonly string[];
  readonly r: readonly (string | number)[];
};

export function packNearGuinnessPrices(
  prices: readonly NearGuinnessPrice[],
): PackedNearGuinnessPrices {
  const s: string[] = [];
  const index = new Map<string, number>();
  const intern = (value: string | null | undefined): number => {
    if (value == null) return -1;
    const hit = index.get(value);
    if (hit !== undefined) return hit;
    const next = s.length;
    s.push(value);
    index.set(value, next);
    return next;
  };
  const r: (string | number)[] = [];
  for (const [venueId, priceGbp, observedOn, publisher] of prices) {
    r.push(venueId, priceGbp, intern(observedOn), intern(publisher));
  }
  return { s, r };
}

export function unpackNearGuinnessPrices(
  input: readonly NearGuinnessPrice[] | PackedNearGuinnessPrices | undefined,
): readonly NearGuinnessPrice[] | undefined {
  if (!input) return undefined;
  if (Array.isArray(input)) return input;
  const { s, r } = input as PackedNearGuinnessPrices;
  const rows: NearGuinnessPrice[] = [];
  for (let i = 0; i + 3 < r.length; i += 4) {
    const venueId = r[i];
    const priceGbp = r[i + 1];
    const dayIdx = r[i + 2];
    const pubIdx = r[i + 3];
    if (typeof venueId !== "string" || typeof priceGbp !== "number") continue;
    rows.push([
      venueId,
      priceGbp,
      typeof dayIdx === "number" && dayIdx >= 0 ? (s[dayIdx] ?? null) : null,
      typeof pubIdx === "number" && pubIdx >= 0 ? (s[pubIdx] ?? null) : null,
    ]);
  }
  return rows;
}

export type NearGuinnessAnswer = {
  id: string;
  name: string;
  priceGbp: number;
  observedOn: string | null;
  walkMinutes: number;
};

/**
 * The cheapest sourced Guinness within a 15 minute walk of (lat, lng).
 * Preserve the original subset: public venues with a positive listed anchor
 * and valid coordinates in the Near index. Qualify the Guinness row itself,
 * independently of that anchor's evidence. Null when none is in reach.
 */
export function cheapestGuinnessNearby(
  lat: number,
  lng: number,
  venues: readonly PricedPoint[],
  prices: readonly NearGuinnessPrice[],
): NearGuinnessAnswer | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || prices.length === 0) return null;
  const byVenue = new Map<string, NearGuinnessPrice>();
  for (const entry of prices) {
    const [id, priceGbp] = entry;
    if (typeof id !== "string" || comparablePint({ cheapestPrice: priceGbp, priceSource: entry[3], measure: "pint" }) === null) continue;
    const held = byVenue.get(id);
    if (!held || priceGbp < held[1]) byVenue.set(id, entry);
  }

  let best: NearGuinnessAnswer | null = null;
  let bestKm = Number.POSITIVE_INFINITY;
  for (const point of venues) {
    const entry = byVenue.get(point.id);
    if (!entry || !isPublicRankablePub(point)) continue;
    if (typeof point.cheapestPrice !== "number" || !Number.isFinite(point.cheapestPrice) || point.cheapestPrice <= 0) continue;
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) continue;
    const km = haversineKm([lng, lat], [point.lng, point.lat]);
    const walkMinutes = walkMinutesFromKm(km);
    if (walkMinutes > NEAR_GUINNESS_WALK_MINUTES) continue;
    const priceGbp = entry[1];
    if (!best || priceGbp < best.priceGbp || (priceGbp === best.priceGbp && km < bestKm)) {
      best = { id: point.id, name: point.name, priceGbp, observedOn: entry[2] ?? null, walkMinutes };
      bestKm = km;
    }
  }
  return best;
}

export function nearGuinnessLine(answer: NearGuinnessAnswer): string {
  return `Cheapest Guinness within about ${NEAR_GUINNESS_WALK_MINUTES} minutes: ${answer.name}, ${formatGbp(answer.priceGbp)}`;
}
