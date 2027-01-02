import { drinkNounInSentence } from "@/lib/drinkBrands";
import type { MapListPriceEvidence } from "@/lib/mapVenueListPrice";
import { pintCapQualification, type PintCapQualification } from "@/lib/pintCapMatches";
import { hasPintPriceCap, NO_PINT_PRICE_CAP } from "@/lib/pintPriceCapValue";
import { formatGbp, formatMoneyPence, poundFigureFor, type PriceCurrency } from "@/lib/formatGbp";
import { buildLogNearbyCandidates, type LogNearbyCandidate } from "@/lib/mapLogIntent";
import { haversineKm } from "@/lib/haversine";
import type { LondonVenue } from "@/lib/londonVenueShards";
import { basePubPint } from "@/lib/loggedPints";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { hasPintPriceSemantics, type Venue } from "@/lib/venues";
import {
  drinkLensCoverageNote,
  drinkLensUnknownSentence,
  type CategoryPriceIndexStatus,
  type MapLensPrice,
} from "@/lib/mapExperienceLens";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { compactVenueAnchor, type CompactVenueAnchor } from "@/lib/venueAnchorPresentation";
import { comparableLensPrice, comparablePintAlternative, selectedVenuePintEvidence } from "@/lib/comparableVenuePint";
import { isComparablePintServing } from "@/lib/comparablePint.mjs";
import { beerPintServing } from "@/lib/beerPintServing";
import { measureNamedInDrinkText } from "@/lib/drinkMeasureText.mjs";
import type { PriceFall } from "@/lib/priceFall";
import { priceStandingFor } from "@/lib/priceTier";
import { type VenuePriceLane, venueBundlePrices, venuePriceLane, venuePriceLaneObservedGbp, venueSourcedPrice } from "@/lib/venuePriceLane";
import { isNonPublicVenue, isPublicRankablePub, isPubVenueKind } from "@/lib/venueKindFilters";
import { CITY_PUBS_REACH_KM } from "@/lib/mapPriceAreas";
import { venueHasRecordedPint, type ZonePintIndex } from "@/lib/zones";

export const SEE_PINT_PRICE = "See price";

/** A recorded pint can arrive with the detail before the list has a comparable figure. */
export function pendingPintLabel(venue: Venue, zoneIndex: ZonePintIndex | null): string | null {
  return isPubVenueKind(venue.kind) && venueHasRecordedPint(venue, zoneIndex) ? SEE_PINT_PRICE : null;
}

export type MapVenueListVenueSignals = ReadonlyMap<
  string,
  { latestContributorPrice: number | null; latestContributorAt?: number | null; pintTrust?: unknown; priceFall?: PriceFall | null }
>;

// Accessibility contract (WCAG 2.1.1): WebGL pins are pointer-only. This is the
// pure model behind the DOM "List view", the keyboard-reachable parallel to
// the canvas. It reuses the existing nearby-picker builder so the list rows are
// the SAME shape (name + price + optional distance) the log-drop picker uses,
// and selection from a row drives the SAME select handler a pin tap does.

/**
 * What a list of the pubs in view says when the venue index read refused. It
 * is never an empty view: we did not look, so nothing is known to be absent.
 * A list with other rows still says it, because the priced pubs are missing.
 * A list on screen carries this failure and its Retry, so the map's own notice
 * stands down under it (mapSplitList.css, mapVenueList.css).
 */
export const VENUE_LIST_READ_FAILED = {
  status: "Pubs didn’t load",
  line: "Couldn’t load pubs.",
  partialLine: "Some pubs with prices are missing.",
} as const;

/** How List view orders the pubs currently in view. Default stays nearest. */
export type MapVenueListSortMode = "nearest" | "cheapest";

export type MapVenueListModel = {
  /**
   * Rows to render. Default order is nearest-first to the viewport centre when
   * known; "cheapest" ranks priced pubs ascending and leaves unpriced pubs last.
   */
  rows: (LogNearbyCandidate & { imageUrl?: string | null; capQualification?: PintCapQualification; priceEvidence?: MapListPriceEvidence | null; rankGbp?: number | null; pintFigure?: number | null })[];
  /** Total venues in the list before its row limit. */
  total: number;
  /** Rows actually shown (post-cap). */
  shown: number;
  /** True when the cap hid some of the on-map venues. */
  truncated: boolean;
  /** The order of a drink list whose reader can choose one. */
  drinkSort?: MapVenueListSortMode;
  /** The phone model applies exact drink-price membership and cheapest order. */
  drinkList?: boolean;
  nonPintLens?: boolean;
  uncappedPints?: boolean;
  /** The reader's pint cap, while it owns the phone list. */
  pintCapPence?: number | null;
  /** The phone list's honest empty state while a drink owns the list. */
  emptyMessage?: string;
  /**
   * What the selected drink's cross-venue read managed, or null when it
   * answered in full. This list is the DOM parallel to the pins, so it owes a
   * non-visual reader the same sentence the visual surfaces print: a read that
   * FAILED may never leave rows reading as a settled "none logged here".
   */
  coverageNote: string | null;
};

export type UkBasePubListRow = {
  id: string;
  name: string;
  priceLabel: string;
  rankGbp?: number | null;
  rankEur?: number;
  distanceKm?: number;
  pub: UkBasePub;
};

export type SelectedBasePub = UkBasePub & {
  searchedPint?: { label: string; priceLabel: string | null; pending: boolean; message: string; serving?: string };
};

/** Curated venues and cafes use pounds. Mixed views keep the pound order. */
export function onlyEuroPubs(rows: readonly UkBasePubListRow[], otherVenues = 0): boolean {
  return otherVenues === 0 && rows.length > 0 && rows.every(({ pub }) => pub.currency === "EUR");
}

export const NO_PINT_PRICES = "No pint prices in this view.";

export function pintOrderNote<T>(rows: readonly T[] | null | undefined, priced: (row: T) => boolean, euro: (row: T) => boolean, cheapest: boolean) {
  if (!rows?.length) return null;
  if (!rows.some(priced)) return NO_PINT_PRICES;
  return cheapest && rows.some(euro) && !rows.every(euro) ? "Only pound prices are ranked." : null;
}

function comparableBasePint(pub: UkBasePub) {
  // The Irish layer includes public bars with a recorded pint, never a bar's generic drink price.
  return pub.currency === "EUR" ? pub.kind !== "club" && !isNonPublicVenue(pub) : isPublicRankablePub(pub);
}

export function basePintFigures(pub: UkBasePub, amount: number) {
  return {
    priceLabel: formatMoneyPence(amount, pub.currency ?? "GBP"),
    rankGbp: pub.currency === "EUR" ? null : poundFigureFor(pub.id, amount / 100),
    ...(pub.currency === "EUR" && comparableBasePint(pub) ? { rankEur: amount / 100 } : {}),
  };
}

/** An empty beer lookup must never fall back to the cheapest pint. */
export function basePintPrices(
  rows: readonly UkBasePubListRow[], maxMinor: number | null,
  currency: PriceCurrency = maxMinor === null && onlyEuroPubs(rows) ? "EUR" : "GBP",
  beerPrices?: ReadonlyMap<string, number>,
) {
  const prices = new Map<string, number>();
  for (const { pub } of rows) {
    if ((pub.currency ?? "GBP") !== currency || !comparableBasePint(pub)) continue;
    const amount = beerPrices ? beerPrices.get(pub.id) : basePubPint(pub)?.[0];
    if (amount != null && (maxMinor === null || amount <= maxMinor)) prices.set(pub.id, amount);
  }
  return prices;
}

export function basePintSearchRows(
  rows: readonly UkBasePubListRow[], maxMinor: number | null,
  currency: PriceCurrency = maxMinor === null && onlyEuroPubs(rows) ? "EUR" : "GBP",
  beerPrices?: ReadonlyMap<string, number>,
) {
  const prices = basePintPrices(rows, maxMinor, currency, beerPrices);
  return rows.flatMap((row) => {
    const amount = prices.get(row.id);
    return amount === undefined ? [] : [{ row, amount }];
  }).sort((a, b) => a.amount - b.amount).slice(0, 6)
    .map(({ row, amount }) => ({ ...row, ...basePintFigures(row.pub, amount) }));
}

export type UkBasePubListModel = {
  rows: UkBasePubListRow[];
  total: number;
  shown: number;
  truncated: boolean;
};

/**
 * Exact rendered membership for pitched and rotated maps.
 *
 * MapLibre's geographic bounds are the axis-aligned box around the rendered
 * quadrilateral, so its corners can name pubs that are actually off canvas.
 * The map supplies its own projection here instead. This reads coordinates
 * only and never queries rendered features or performs canvas hit-testing.
 */
export function projectedItemIdsInViewport<T extends { id: string }>(
  items: readonly T[],
  project: (item: T) => { x: number; y: number },
  viewport: { width: number; height: number },
): string[] {
  if (
    !Number.isFinite(viewport.width) ||
    !Number.isFinite(viewport.height) ||
    viewport.width <= 0 ||
    viewport.height <= 0
  ) {
    return [];
  }
  return items.flatMap((item) => {
    let point: { x: number; y: number };
    try {
      point = project(item);
    } catch {
      return [];
    }
    if (
      !Number.isFinite(point.x) ||
      !Number.isFinite(point.y) ||
      point.x < 0 ||
      point.x > viewport.width ||
      point.y < 0 ||
      point.y > viewport.height
    ) {
      return [];
    }
    return [item.id];
  });
}

/**
 * Pint-default figure the list rows and pins share: map-authority contributor
 * price from venueSignals when present, else the curated cheapest. A bare
 * non-pub figure without complete provenance is not shown on the row.
 */
function mapVenueListPintPrice(
  venue: Venue,
  venueSignals: MapVenueListVenueSignals | null,
): number | null {
  if (!hasPintPriceSemantics(venue) && compactVenueAnchor(venue) === null) {
    return null;
  }
  const price =
    venueSignals?.get(venue.id)?.latestContributorPrice ?? venue.cheapestPrice ?? null;
  return typeof price === "number" && Number.isFinite(price) && price > 0
    ? price
    : null;
}

/**
 * A lens figure as a row wears it. A sourced anchor's figure is the anchor's
 * own, so it wears the anchor (whose label already names it) over the bare
 * figure. Any other lens figure wears the drink it is for, "<category> · £X",
 * and no anchor, because the anchor's label and source are not its evidence.
 */
function mapVenueListLensPrice(
  lensPrice: MapLensPrice,
  anchor: CompactVenueAnchor | null,
): { priceLabel: string; anchor: CompactVenueAnchor | null } {
  if (lensPrice.source === "sourced-anchor" && anchor) {
    return { priceLabel: formatGbp(lensPrice.priceGbp), anchor };
  }
  return {
    priceLabel: `${lensPrice.categoryLabel} · ${formatGbp(lensPrice.priceGbp)}`,
    anchor: null,
  };
}

export function mapVenueListPintAnchor(venue: Venue, venueSignals: MapVenueListVenueSignals | null, resolvedLane?: VenuePriceLane | null): CompactVenueAnchor | null {
  return isObservedPintLane(resolvedLane === undefined ? mapVenuePintLane(venue, venueSignals, null) : resolvedLane) ? null : compactVenueAnchor(venue);
}

export function mapVenueListPintIsObserved(
  venue: Venue,
  venueSignals: MapVenueListVenueSignals | null,
  zoneIndex: ZonePintIndex | null,
): boolean {
  return isObservedPintLane(mapVenuePintLane(venue, venueSignals, zoneIndex));
}

/** The lanes whose own figure is the pub's pint, as the pin reads them (lib/mapGeoJson.ts). */
function isObservedPintLane(lane: VenuePriceLane | null): lane is Extract<VenuePriceLane, { lane: "contributor" | "listed" | "sourced" }> {
  return lane?.lane === "contributor" || lane?.lane === "listed" || lane?.lane === "sourced";
}

function listedPintComparable(listed: Extract<VenuePriceLane, { lane: "listed" }>["listed"]): boolean {
  return beerPintServing("beer", listed.servingSize, listed.drinkLabel, true);
}

function mapVenuePintLane(venue: Venue, signals: MapVenueListVenueSignals | null, zoneIndex: ZonePintIndex | null) {
  const input = measureNamedInDrinkText(venue.anchorLabel) !== null ? { ...venue, anchorLabel: undefined } : venue;
  return venuePriceLane(input, signals?.get(venue.id)?.latestContributorPrice, venueSourcedPrice(venue), venueBundlePrices(venue, zoneIndex));
}

/** The pint-default figure a row prints: the pin's own figure, then the pub's lane, then its zone estimate. */
export function mapVenueListPintFigure(
  venue: Venue,
  venueSignals: MapVenueListVenueSignals | null,
  zoneIndex: ZonePintIndex | null,
  maxPrice: number = NO_PINT_PRICE_CAP,
  resolvedLane?: VenuePriceLane | null,
): number | null {
  const price = mapVenueListPintPrice(venue, venueSignals);
  const signal = venueSignals?.get(venue.id);
  const lane = resolvedLane === undefined ? mapVenuePintLane(venue, venueSignals, zoneIndex) : resolvedLane;
  if (lane?.lane === "listed" && !listedPintComparable(lane.listed)) return comparablePintAlternative(venue, signal);
  if (lane?.lane === "baseline" && !isComparablePintServing(selectedVenuePintEvidence(venue))) return comparablePintAlternative(venue, signal);
  if (isObservedPintLane(lane)) return venuePriceLaneObservedGbp(lane);
  if (!isPubVenueKind(venue.kind)) return price;
  if (price !== null || hasPintPriceCap(maxPrice)) return price;
  if (lane && lane.lane !== "estimate") return venuePriceLaneObservedGbp(lane);
  return lane?.lane === "estimate" ? priceStandingFor({ estimate: lane.estimate }).priceGbp : null;
}

/**
 * The figure List view may rank on. An active drink lens keeps its own rules.
 */
export function mapVenueListSortPrice(
  venue: Venue,
  lensPrices: ReadonlyMap<string, MapLensPrice> | null,
  venueSignals: MapVenueListVenueSignals | null = null,
  zoneIndex: ZonePintIndex | null = null,
  maxPrice: number = NO_PINT_PRICE_CAP,
  resolvedLane?: VenuePriceLane | null,
  resolvedFigure?: number | null,
): number | null {
  if (lensPrices !== null) {
    const lensPrice = lensPrices.get(venue.id);
    const price = lensPrice ? comparableLensPrice(lensPrice, venue) : null;
    return typeof price === "number" && Number.isFinite(price) && price > 0
      ? price
      : null;
  }
  const lane = resolvedLane === undefined ? mapVenuePintLane(venue, venueSignals, zoneIndex) : resolvedLane;
  if (!isPubVenueKind(venue.kind) && (lane?.lane === "anchor" || (!lane && venue.anchorLabel))) return null;
  if (lane?.lane === "estimate" && isPubVenueKind(venue.kind) && mapVenueListPintPrice(venue, venueSignals) === null) return null;
  const listed = lane?.lane === "listed" ? lane.listed : null;
  if (listed && !listedPintComparable(listed)) return hasPintPriceCap(maxPrice) ? null : resolvedFigure === undefined ? comparablePintAlternative(venue, venueSignals?.get(venue.id)) : resolvedFigure;
  if (lane?.lane === "baseline" && !isComparablePintServing(selectedVenuePintEvidence(venue))) return hasPintPriceCap(maxPrice) ? null : resolvedFigure === undefined ? comparablePintAlternative(venue, venueSignals?.get(venue.id)) : resolvedFigure;
  const comparable = lane?.lane === "contributor" || (listed
    ? true
    : (lane?.lane === "sourced" || measureNamedInDrinkText(venue.anchorLabel) === null) &&
      isComparablePintServing(selectedVenuePintEvidence(venue)));
  return comparable ? resolvedFigure === undefined ? mapVenueListPintFigure(venue, venueSignals, zoneIndex, maxPrice, lane) : resolvedFigure : null;
}

/**
 * Build the keyboard/AT-reachable list of the venues currently on the map.
 *
 * Default order is nearest-first to the viewport centre so the list mirrors
 * what the eye sees on the canvas; without a viewport fix it preserves the
 * filtered map order. "cheapest" ranks priced pubs ascending (active drink lens
 * when set) and leaves the rest last, a row that still prints a figure (a zone
 * estimate, an unrankable lens price) before a row with none, nearest among
 * themselves. Pure and deterministic — safe on empty input.
 */
export function buildMapVenueListModel(
  venues: Venue[],
  viewportCenter: [number, number] | null,
  limit: number = venues.length,
  lensPrices: ReadonlyMap<string, MapLensPrice> | null = null,
  lensCategoryLabel: string = "this view",
  lensStatus: CategoryPriceIndexStatus = "ready",
  sortMode: MapVenueListSortMode = "nearest",
  venueSignals: MapVenueListVenueSignals | null = null,
  zoneIndex: ZonePintIndex | null = null,
  maxPrice: number = NO_PINT_PRICE_CAP,
): MapVenueListModel {
  const total = venues.length;
  const origin =
    viewportCenter &&
    Number.isFinite(viewportCenter[0]) &&
    Number.isFinite(viewportCenter[1])
      ? { lng: viewportCenter[0], lat: viewportCenter[1] }
      : null;
  const baseRows = buildLogNearbyCandidates(venues, venues.length, origin);
  const venueById = new Map(venues.map((item) => [item.id, item]));
  const lanes = lensPrices === null ? new Map(venues.map((item) => [item.id, mapVenuePintLane(item, venueSignals, zoneIndex)])) : null;
  const drinkNoun = drinkNounInSentence(lensCategoryLabel);
  // A row is read on its own, so its unknown wording carries the finding too -
  // the note below is not always heard beside it.
  const unknownLabel = drinkLensUnknownSentence(drinkNoun, lensStatus);
  const labelledRows =
    lensPrices === null
      ? baseRows.map((row) => {
          const item = venueById.get(row.id);
          if (!item) return row;
          // A pub's figure wears its band; an anchor is not a pint and wears none.
          const lane = lanes?.get(item.id) ?? null;
          const figure = mapVenueListPintFigure(item, venueSignals, zoneIndex, maxPrice, lane);
          const pint = hasPintPriceSemantics(item) &&
            (mapVenueListPintPrice(item, venueSignals) !== null || isObservedPintLane(lane)) ? figure : null;
          return {
            ...row,
            imageUrl: item.imageUrl,
            anchor: mapVenueListPintAnchor(item, venueSignals, lane),
            pintFigure: figure,
            priceLabel: figure !== null ? formatGbp(figure) : hasPintPriceCap(maxPrice) ? "No pint price to compare"
              : (!lane && pendingPintLabel(item, zoneIndex)) || "Price TBD",
            priceBand: priceBand(pint, priceBandAreaForVenue(item.id, item)),
          };
        })
      : baseRows.map((row) => {
          const lensPrice = lensPrices.get(row.id);
          return {
            ...row,
            imageUrl: venueById.get(row.id)?.imageUrl,
            ...(lensPrice
              ? mapVenueListLensPrice(lensPrice, row.anchor)
              : { priceLabel: unknownLabel, anchor: null }),
            priceBand:
              lensPrice && lensPrice.category === "beer"
                ? priceBand(lensPrice.priceGbp, priceBandAreaForVenue(row.id, venueById.get(row.id)))
                : null,
          };
        });
  const rankById = sortMode === "cheapest" ? new Map(labelledRows.map((row) => {
    const item = venueById.get(row.id)!;
    const figure = "pintFigure" in row ? row.pintFigure : undefined;
    return [row.id, mapVenueListSortPrice(item, lensPrices, venueSignals, zoneIndex, maxPrice, lanes?.get(item.id), figure)] as const;
  })) : null;
  const rows = rankById ? sortMapVenueListRowsCheapest(labelledRows, rankById) : labelledRows;
  const limitedRows = rows.slice(0, Math.max(0, Math.floor(limit)));
  const qualifiedRows = hasPintPriceCap(maxPrice) ? limitedRows.map((row) => {
    const item = venueById.get(row.id)!;
    return { ...row, capQualification: pintCapQualification(item, maxPrice, venueSignals?.get(row.id)) };
  }) : limitedRows;
  const rankedRows = sortMode === "cheapest" ? qualifiedRows.map((row) => ({
    ...row, rankGbp: rankById?.get(row.id) ?? null,
  })) : qualifiedRows;
  return {
    rows: rankedRows,
    uncappedPints: lensPrices === null && lensCategoryLabel === "this view" && !hasPintPriceCap(maxPrice),
    nonPintLens: lensCategoryLabel !== "this view" && !(drinkNoun === "cocktail" && lensStatus === "ready" && lensPrices !== null && !venues.some((venue) => lensPrices.has(venue.id))),
    total,
    shown: qualifiedRows.length,
    truncated: total > qualifiedRows.length,
    coverageNote:
      lensPrices === null ? null : drinkLensCoverageNote(drinkNoun, lensStatus),
  };
}

/**
 * The list's answer while it is CLOSED: the count the chrome prints, and no
 * rows. A closed list renders nothing (MapVenueList), but the full model sorts
 * every venue in view by distance and labels each one, and it was rebuilt on
 * every camera frame and every venue tap - a long task on a phone for a panel
 * nobody had open (map-p99-vitals-tail). Opening the list builds the real one.
 */
export function closedMapVenueListModel(total: number): MapVenueListModel {
  return { rows: [], total, shown: 0, truncated: total > 0, coverageNote: null };
}

function sortMapVenueListRowsCheapest(
  rows: LogNearbyCandidate[],
  rankById: ReadonlyMap<string, number | null>,
): LogNearbyCandidate[] {
  return [...rows].sort((left, right) => {
    const leftPrice = rankById.get(left.id) ?? null;
    const rightPrice = rankById.get(right.id) ?? null;
    if (leftPrice !== null && rightPrice !== null) {
      return compareCheapest(left, leftPrice, right, rightPrice);
    }
    if (leftPrice !== null) return -1;
    if (rightPrice !== null) return 1;
    return (
      figureRank(left) - figureRank(right) ||
      (left.distanceKm ?? Number.POSITIVE_INFINITY) -
        (right.distanceKm ?? Number.POSITIVE_INFINITY) ||
      left.name.localeCompare(right.name) ||
      left.id.localeCompare(right.id)
    );
  });
}

/**
 * Whether an unranked row still prints a figure. Every figure this list can
 * render - a recorded price, a lens price, a zone estimate - carries
 * the £ sign; every no-price label ("Price TBD", "No X price logged") is words.
 * The label is the same string the reader sees, so the order can never disagree
 * with it.
 */
function figureRank(row: LogNearbyCandidate): number {
  return row.priceLabel.includes("£") || row.priceLabel.includes("€") ? 0 : 1;
}

/** The cheapest order between two priced entries: price, then name, then id. */
function compareCheapest(
  left: { name: string; id: string },
  leftPrice: number,
  right: { name: string; id: string },
  rightPrice: number,
): number {
  return (
    leftPrice - rightPrice ||
    left.name.localeCompare(right.name) ||
    left.id.localeCompare(right.id)
  );
}

/**
 * The venue in view that List view's "cheapest" order puts first, with the
 * figure it ranked on. It reads the list's own sort price and comparator, so
 * the peek answer and the first row of the list can never disagree. Null when
 * nothing in view carries a comparable price for the active lane.
 */
export function mapVenueListCheapest(
  venues: readonly Venue[],
  lensPrices: ReadonlyMap<string, MapLensPrice> | null = null,
  venueSignals: MapVenueListVenueSignals | null = null,
  zoneIndex: ZonePintIndex | null = null,
  maxPrice: number = NO_PINT_PRICE_CAP,
): { venue: Venue; priceGbp: number } | null {
  let best: { venue: Venue; priceGbp: number } | null = null;
  for (const venue of venues) {
    const priceGbp = mapVenueListSortPrice(venue, lensPrices, venueSignals, zoneIndex, maxPrice);
    if (priceGbp === null) continue;
    if (best === null || compareCheapest(venue, priceGbp, best.venue, best.priceGbp) < 0) {
      best = { venue, priceGbp };
    }
  }
  return best;
}

export function buildUkBasePubListModel(
  pubs: UkBasePub[],
  viewportCenter: [number, number] | null,
  limit: number = pubs.length,
): UkBasePubListModel {
  const origin =
    viewportCenter &&
    Number.isFinite(viewportCenter[0]) &&
    Number.isFinite(viewportCenter[1])
      ? { lng: viewportCenter[0], lat: viewportCenter[1] }
      : null;
  // An unnamed pub is a bare pin, not a row: a list of "Pub" repeated down a
  // street says nothing a reader can act on.
  const listed = pubs.filter((pub) => !pub.unnamed);
  const rows = listed.map<UkBasePubListRow>((pub) => {
    const pint = basePubPint(pub);
    return {
      id: pub.id,
      name: pub.name,
      ...(pint ? basePintFigures(pub, pint[0]) : {
        priceLabel: pub.kind === "club" ? "Club" : pub.mapEstimateLabel ?? `Other ${pub.kind}`, rankGbp: null,
      }),
      ...(origin ? { distanceKm: haversineKm([origin.lng, origin.lat], [pub.lng, pub.lat]) } : {}),
      pub,
    };
  });
  if (origin) {
    rows.sort(
      (left, right) =>
        (left.distanceKm ?? Number.POSITIVE_INFINITY) -
          (right.distanceKm ?? Number.POSITIVE_INFINITY) ||
        left.name.localeCompare(right.name) ||
        left.id.localeCompare(right.id),
    );
  }
  const bounded = rows.slice(0, Math.max(0, Math.floor(limit)));
  return {
    rows: bounded,
    total: listed.length,
    shown: bounded.length,
    truncated: listed.length > bounded.length,
  };
}

type LondonRestaurantListRow = {
  id: string;
  name: string;
  priceLabel: "Restaurant · no price";
  distanceKm?: number;
  /** Where the pin is, so the list beside the map can point at it (MapSplitList). */
  lng?: number;
  lat?: number;
};

/** The DOM parallel to the London restaurant pins (lib/londonRestaurants.ts). */
export type LondonRestaurantListModel = {
  rows: LondonRestaurantListRow[];
  total: number;
  shown: number;
  truncated: boolean;
};

/**
 * The restaurants the canvas has in view, nearest the viewport centre first,
 * on the deal `buildUkBasePubListModel` takes: a real row for every restaurant
 * pin, so a keyboard or screen-reader user can reach each one. A restaurant
 * carries no price, so the row says so rather than borrowing one.
 */
export function buildLondonRestaurantListModel(
  restaurants: readonly LondonVenue[],
  viewportCenter: [number, number] | null,
  limit: number = restaurants.length,
): LondonRestaurantListModel {
  const origin =
    viewportCenter &&
    Number.isFinite(viewportCenter[0]) &&
    Number.isFinite(viewportCenter[1])
      ? viewportCenter
      : null;
  const rows = restaurants.map<LondonRestaurantListRow>((restaurant) => ({
    id: restaurant.id,
    name: restaurant.name,
    priceLabel: "Restaurant · no price",
    lng: restaurant.lng,
    lat: restaurant.lat,
    ...(origin
      ? { distanceKm: haversineKm(origin, [restaurant.lng, restaurant.lat]) }
      : {}),
  }));
  if (origin) {
    rows.sort(
      (left, right) =>
        (left.distanceKm ?? Number.POSITIVE_INFINITY) -
          (right.distanceKm ?? Number.POSITIVE_INFINITY) ||
        left.name.localeCompare(right.name) ||
        left.id.localeCompare(right.id),
    );
  }
  const listed = (rows[0]?.distanceKm ?? 0) > CITY_PUBS_REACH_KM ? [] : rows;
  const bounded = listed.slice(0, Math.max(0, Math.floor(limit)));
  return {
    rows: bounded,
    total: listed.length,
    shown: bounded.length,
    truncated: listed.length > bounded.length,
  };
}

/**
 * One answer for List view's groups (priced venues, base pubs, restaurants):
 * the counts the header prints, and the first row, which takes focus when the
 * list opens. Row ids are unique across groups, so the first row of the first
 * non-empty group is the one.
 */
export function summarizeListGroups(
  groups: readonly {
    rows: readonly { id: string }[];
    total: number;
    shown: number;
    truncated: boolean;
  }[],
): { total: number; shown: number; truncated: boolean; firstRowId: string | undefined } {
  return {
    total: groups.reduce((sum, group) => sum + group.total, 0),
    shown: groups.reduce((sum, group) => sum + group.shown, 0),
    truncated: groups.some((group) => group.truncated),
    firstRowId: groups.find((group) => group.rows.length > 0)?.rows[0]?.id,
  };
}
