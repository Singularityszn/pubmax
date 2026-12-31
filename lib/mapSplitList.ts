// THE LIST BESIDE THE MAP (launch plan 1 Nov 2026, section 5: "Desktop list
// and map side by side"). From 1024px Explore shows the pubs in the current
// map view in a column on the left, and the map on the right, and the two move
// together. This module is the pure half: which venues the column lists, how
// each row is priced, and in which order.
//
// It reads no data of its own. Membership is the map's own projection of the
// venues on screen (`projectedItemIdsInViewport`, the same one List view
// reads), and the price on a row is the venue sheet's own reading: the ONE
// precedence in lib/venuePriceLane.ts, worded by the phone peek's chip
// (`peekPriceChip`). Nothing here decides a price, a standing or a trust state.

import type { VenueSignal } from "@/lib/venueSignal";
import { BEERS, favoritePintPriceEvidence, type Beer } from "@/lib/beers";
import { coffeePilotDrinkLabel, type CoffeePilotListRow } from "@/lib/coffeePilot";
import { comparablePint, isComparablePintServing } from "@/lib/comparablePint.mjs";
import { comparableLensPrice, comparablePintAlternative, comparableVenuePint, selectedVenuePintEvidence } from "@/lib/comparableVenuePint";
import { beerPintServing } from "@/lib/beerPintServing";
import { haversineKm } from "@/lib/haversine";
import {
  drinkLensUnknownRowLabel,
  type CategoryPriceIndexStatus,
  type MapLensPrice,
} from "@/lib/mapExperienceLens";
import {
  onlyEuroPubs,
  pendingPintLabel,
  type LondonRestaurantListModel,
  type UkBasePubListModel,
} from "@/lib/mapVenueList";
import { dropLaneInputsFor, type PintTrustState } from "@/lib/pintTrust";
import { basePubsWithinPintCap, hasDrinkListPrice } from "@/lib/mapDrinkList";
import { peekPriceChip } from "@/lib/pubMap";
import { filterVenuesByDrinkMax } from "@/lib/pourBudgetFilter";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { isPubVenueKind, venueKindLabel } from "@/lib/venueKindFilters";
import { compactVenueAnchor, type CompactVenueAnchor } from "@/lib/venueAnchorPresentation";
import {
  venueBundlePrices,
  venuePriceLane,
  venueSourcedPrice,
  type VenuePriceLane,
} from "@/lib/venuePriceLane";
import { filterVenues, formatPrice, initialFilters, type Filters, type Venue } from "@/lib/venues";
import { walkMinutesFromKm } from "@/lib/walkMinutes";
import type { ZonePintIndex } from "@/lib/zones";

/** The list waits this long after the map settles before it re-reads the view. */
export const MAP_SPLIT_LIST_DEBOUNCE_MS = 250;

/** Rows drawn at once. "Show more" adds this many again, so every venue stays reachable. */
export const MAP_SPLIT_LIST_PAGE_SIZE = 40;

/** How the column orders the venues it lists. No score, no rating: a price or a distance. */
export type MapSplitListSort = "cheapest" | "nearest";

/** The words a row prints when the map holds no price for the venue at all. */
const MAP_SPLIT_LIST_NO_PRICE = "No price yet";

export type MapSplitListPrice = {
  drinkCategory?: MapLensPrice["category"] | null;
  /** The selected anchor details, when the row displays an anchor. */
  anchor?: CompactVenueAnchor;
  /** The printed figure, or null when this reading holds none. */
  figure: string | null;
  /** The figure a band is read from, or null when the reading withholds a band. */
  bandGbp: number | null;
  /** An observed non-anchor figure uses the price badge. Anchors and estimates stay plain. */
  observed: boolean;
  /** The line under the row: the drink a figure is for, why there is no figure, or empty. */
  caption: string;
  /** The drop lane's trust state, carried the way the peek chip carries it. */
  trust: PintTrustState | null;
  /**
   * The figure the cheapest order ranks on, or null when this row may not lead
   * a cheapest list. Only a figure the map itself paints may: a drinker's
   * report waiting for a second drinker, a split, an aged report and a
   * modelled estimate follow every ranked row (launch plan 1 Nov 2026: an
   * estimate is never called cheapest).
   */
  rankGbp: number | null;
};

export type MapSplitListRow = {
  id: string;
  name: string;
  lng: number;
  lat: number;
  /** A curated venue or pilot cafe opens its sheet; the base and restaurant groups carry no price. */
  group: "venue" | "cafe" | "base" | "restaurant";
  /** Straight-line distance from the reader, else from the middle of the map. */
  distanceKm: number | null;
  distanceOrigin: "you" | "map centre";
  /** Minutes on foot from the reader's own fix, or null when there is none. */
  walkMinutes: number | null;
  /** The sheet's reading for a curated venue; null for the unpriced groups. */
  price: MapSplitListPrice | null;
  rankEur?: number;
  /** What an unpriced row says instead ("Other pub · no listed price"). */
  unpricedLabel: string | null;
  venue: Venue | null;
  basePub: UkBasePub | null;
};

type Point = { lng: number; lat: number };

const NO_PRICE: MapSplitListPrice = {
  figure: null,
  bandGbp: null,
  observed: false,
  caption: MAP_SPLIT_LIST_NO_PRICE,
  trust: null,
  rankGbp: null,
};

/** The lanes whose figure the map paints on the pin, and so may lead a cheapest list. */
const RANKED_LANES: ReadonlySet<VenuePriceLane["lane"]> = new Set([
  "contributor",
  "sourced",
  "listed",
  "baseline",
]);

function anchorPresentation(venue: Venue, label: string): CompactVenueAnchor {
  return compactVenueAnchor(venue) ?? { label, sourceUrl: venue.anchorSourceUrl ?? "" };
}

function mapSplitListFavoritePintPrice(venue: Venue, beer: Beer): MapSplitListPrice {
  const price = favoritePintPriceEvidence(venue, beer.id);
  if (!price) return { ...NO_PRICE, caption: `No ${beer.label} price` };
  return {
    ...NO_PRICE,
    figure: formatPrice(price.priceGbp),
    bandGbp: price.priceGbp,
    observed: true,
    caption: beer.label,
    rankGbp: comparablePint({
      cheapestPrice: price.priceGbp,
      priceSource: price.publisher?.label,
    }),
  };
}

/**
 * One curated venue's price, as the venue sheet would print it.
 *
 * The presentation contract is in
 * docs/rules/components-sheets-chrome-and-navigation.md, under
 * "FROM 1024PX THE LIST SITS BESIDE THE MAP, AND THE TWO MOVE TOGETHER".
 */
export function mapSplitListPrice(
  venue: Venue,
  signal: VenueSignal | undefined,
  lens: {
    prices: ReadonlyMap<string, MapLensPrice> | null;
    noun: string | null;
    status: CategoryPriceIndexStatus;
    beer?: Beer;
    uncappedPints?: boolean;
  } = { prices: null, noun: null, status: "ready" },
  zoneIndex: ZonePintIndex | null = null,
): MapSplitListPrice {
  if (lens.prices !== null) {
    const lensPrice = lens.prices.get(venue.id) ?? null;
    if (!lensPrice) {
      return {
        ...NO_PRICE,
        drinkCategory: null,
        caption: drinkLensUnknownRowLabel(
          lens.noun?.toLowerCase() ?? "this view",
          lens.status,
        ),
      };
    }
    return {
      drinkCategory: lensPrice.category,
      figure: formatPrice(lensPrice.priceGbp),
      // A pint lens wears its band; any other drink's figure is not a pint.
      bandGbp: lensPrice.category === "beer" ? lensPrice.priceGbp : null,
      observed: true,
      caption: lensPrice.categoryLabel,
      trust: null,
      rankGbp: comparableLensPrice(lensPrice, venue),
    };
  }

  if (lens.beer) return mapSplitListFavoritePintPrice(venue, lens.beer);

  const bundle = venueBundlePrices(venue, zoneIndex);
  const dropLanes = dropLaneInputsFor(signal);
  const lane = venuePriceLane(
    venue,
    signal?.latestContributorPrice,
    venueSourcedPrice(venue),
    bundle,
    dropLanes.provisional,
    dropLanes.disputed,
  );
  if (lane?.lane === "listed" && (!beerPintServing("beer", lane.listed.servingSize, lane.listed.drinkLabel, true) || comparablePint({
    cheapestPrice: lane.listed.priceGbp, priceSource: lane.listed.sourceUrl, cheapestPint: lane.listed.drinkLabel, measure: "pint",
  }) === null)) {
    const fallback = lens.uncappedPints === false ? null : comparablePintAlternative(venue, signal);
    return fallback === null ? NO_PRICE : { ...NO_PRICE, figure: formatPrice(fallback), bandGbp: fallback, observed: true, caption: "", rankGbp: fallback };
  }
  if (lane?.lane === "baseline" && !isComparablePintServing(selectedVenuePintEvidence(venue))) {
    const fallback = lens.uncappedPints === false ? null : comparablePintAlternative(venue, signal);
    return fallback === null ? NO_PRICE : { ...NO_PRICE, figure: formatPrice(fallback), bandGbp: fallback, observed: true, caption: "", rankGbp: fallback };
  }
  const chip = peekPriceChip(lane, bundle, signal?.pintTrust ?? null);
  if (!lane || !chip) {
    const caption = !lane && lens.uncappedPints !== false && pendingPintLabel(venue, zoneIndex);
    return caption ? { ...NO_PRICE, caption } : NO_PRICE;
  }

  return {
    ...(lane.lane === "anchor" ? { anchor: anchorPresentation(venue, lane.anchorLabel) } : {}),
    figure: chip.figure,
    bandGbp: chip.priceGbp,
    observed: chip.observed,
    caption: "",
    trust: chip.trust,
    rankGbp: !RANKED_LANES.has(lane.lane) ? null : lane.lane === "listed"
      ? beerPintServing("beer", lane.listed.servingSize, lane.listed.drinkLabel, true) ? comparablePint({
          cheapestPrice: lane.listed.priceGbp,
          priceSource: lane.listed.sourceUrl,
          cheapestPint: lane.listed.drinkLabel,
          measure: "pint",
        }) : null
      : comparableVenuePint(venue, signal, false),
  };
}

/** The Filters panel's own feature words, read by the map's own filter rules. */
const FEATURE_FACTS: ReadonlyArray<readonly [keyof Filters, string]> = [
  ["requireBeerGarden", "Beer garden"],
  ["requireOutdoorSeating", "Outdoor seating"],
  ["requireDogFriendly", "Dogs welcome"],
  ["requireLiveSports", "Live sport"],
];

/**
 * One or two facts a row can stand behind: what the place is when it is not a
 * pub, where it is, and the first recorded feature the map's own filters would
 * match it on. Never a score and never a guess: a feature is listed only when
 * the Filters panel would keep this venue for it.
 */
export function mapSplitListFacts(venue: Venue): string[] {
  const facts: string[] = [];
  if (!isPubVenueKind(venue.kind)) facts.push(venueKindLabel(venue.kind));
  const area = venue.locality?.trim() || venue.primaryBorough?.trim();
  if (area) facts.push(area);
  if (facts.length < 2) {
    for (const [key, label] of FEATURE_FACTS) {
      const filters = { ...initialFilters, maxPrice: Number.POSITIVE_INFINITY, [key]: true };
      if (filterVenues([venue], filters).length === 1) {
        facts.push(label);
        break;
      }
    }
  }
  return facts.slice(0, 2);
}

function distanceFrom(origin: Point | null, lng: number, lat: number): number | null {
  if (!origin || !Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  return haversineKm([origin.lng, origin.lat], [lng, lat]);
}

/** Past this the figure is a guess about a long trip, so the walk is left off. */
const MAX_WALK_MINUTES = 30;

function walkFrom(reader: Point | null, lng: number, lat: number): number | null {
  const km = distanceFrom(reader, lng, lat);
  if (km === null) return null;
  const minutes = walkMinutesFromKm(km);
  return minutes <= MAX_WALK_MINUTES ? minutes : null;
}

function validPoint(point: Point | null | undefined): Point | null {
  return point && Number.isFinite(point.lng) && Number.isFinite(point.lat) ? point : null;
}

function byDistance(left: MapSplitListRow, right: MapSplitListRow): number {
  return (
    (left.distanceKm ?? Number.POSITIVE_INFINITY) -
      (right.distanceKm ?? Number.POSITIVE_INFINITY) ||
    left.name.localeCompare(right.name) ||
    left.id.localeCompare(right.id)
  );
}

/**
 * The column's order. "cheapest" ranks every row whose figure the map paints,
 * lowest first; the rows it cannot rank follow, a row that still prints a
 * figure (a report waiting for a second drinker, a split, an aged report, an
 * estimate) before a row with none, nearest first inside each; "nearest" is
 * distance alone. The distance is from the reader when the map knows where
 * they are, else from the middle of the map, the way List view measures it.
 */
function sortMapSplitListRows(
  rows: readonly MapSplitListRow[],
  sort: MapSplitListSort,
): MapSplitListRow[] {
  if (sort === "nearest") return [...rows].sort(byDistance);
  return [...rows].sort((left, right) => {
    const leftRank = left.price?.rankGbp ?? left.rankEur ?? null;
    const rightRank = right.price?.rankGbp ?? right.rankEur ?? null;
    if (leftRank !== null && rightRank !== null) {
      return (
        leftRank - rightRank ||
        left.name.localeCompare(right.name) ||
        left.id.localeCompare(right.id)
      );
    }
    if (leftRank !== null) return -1;
    if (rightRank !== null) return 1;
    return (
      (left.price?.figure ? 0 : 1) - (right.price?.figure ? 0 : 1) ||
      byDistance(left, right)
    );
  });
}

export type MapSplitListInput = {
  /** The curated venues to list, already inside the view and through every map filter. */
  venues: readonly Venue[];
  /** The unpriced OSM pubs in view, as List view holds them. */
  basePubs: UkBasePubListModel["rows"];
  /** The London restaurants in view, as List view holds them. */
  restaurants: LondonRestaurantListModel["rows"];
  /** The Shoreditch pilot cafes in view under the coffee lens (lib/coffeePilot.ts). */
  cafes?: readonly CoffeePilotListRow[];
  /** The UNMERGED Pint Drop signal the venue sheet reads (components/PubMap.tsx). */
  venueSignals: ReadonlyMap<string, VenueSignal>;
  lensPrices?: ReadonlyMap<string, MapLensPrice> | null;
  lensNoun?: string | null;
  lensStatus?: CategoryPriceIndexStatus;
  favoritePint?: string | null;
  /** The published fare-zone medians, so an unpriced pub reads its zone estimate. */
  zoneIndex?: ZonePintIndex | null;
  /** The middle of the map, [lng, lat]. */
  viewportCenter: [number, number] | null;
  /** Where the reader is, when they have shared it. */
  reader: Point | null;
  sort: MapSplitListSort;
  drinkList?: boolean;
  maxDrinkPence?: number | null;
};

export type MapSplitListGroups = {
  venues: MapSplitListRow[];
  cafes: MapSplitListRow[];
  basePubs: MapSplitListRow[];
  restaurants: MapSplitListRow[];
  orderedRows?: MapSplitListRow[];
  total: number;
};

/**
 * Every row the column can list, in the column's order, in three groups: the
 * curated venues the sheet prices, then the pubs and restaurants the map draws
 * with no listed price. Pure and deterministic, and safe on empty input.
 */
export function buildMapSplitListGroups(input: MapSplitListInput): MapSplitListGroups {
  const reader = validPoint(input.reader);
  const center = input.viewportCenter
    ? validPoint({ lng: input.viewportCenter[0], lat: input.viewportCenter[1] })
    : null;
  const origin = reader ?? center;
  const distanceOrigin = reader ? "you" : "map centre";
  const lens = {
    prices: input.lensPrices ?? (input.lensNoun ? new Map() : null),
    noun: input.lensNoun ?? null,
    status: input.lensStatus ?? "ready",
    beer: BEERS.find(({ id }) => id === input.favoritePint),
    uncappedPints: !input.drinkList && input.maxDrinkPence == null,
  };
  const venueRows = input.venues.map<MapSplitListRow>((venue) => ({
    id: venue.id,
    name: venue.name,
    lng: venue.longitude,
    lat: venue.latitude,
    group: "venue",
    distanceOrigin,
    distanceKm: distanceFrom(origin, venue.longitude, venue.latitude),
    walkMinutes: walkFrom(reader, venue.longitude, venue.latitude),
    price: mapSplitListPrice(venue, input.venueSignals.get(venue.id), lens, input.zoneIndex ?? null),
    unpricedLabel: null,
    venue,
    basePub: null,
  }));
  const noCocktailPrices = input.drinkList && input.lensNoun?.toLowerCase() === "cocktail" &&
    input.lensStatus === "ready" && input.lensPrices != null &&
    !venueRows.some((row) => hasDrinkListPrice(row.price, true));
  const pintCapPence = input.drinkList && input.lensNoun == null && input.lensPrices == null ? input.maxDrinkPence ?? null : null;
  const basePubs = pintCapPence !== null ? basePubsWithinPintCap(input.basePubs, pintCapPence)
    : (input.drinkList || input.lensNoun != null) && !noCocktailPrices ? [] : input.basePubs;
  const euro = onlyEuroPubs(basePubs, venueRows.length + (input.cafes?.length ?? 0));
  const baseRows = basePubs.map<MapSplitListRow>((row) => ({
    id: row.id,
    name: row.name,
    lng: row.pub.lng,
    lat: row.pub.lat,
    group: "base",
    rankEur: euro ? row.rankEur : undefined,
    distanceOrigin,
    distanceKm: distanceFrom(origin, row.pub.lng, row.pub.lat),
    walkMinutes: walkFrom(reader, row.pub.lng, row.pub.lat),
    price: row.rankGbp != null ? { figure: null, bandGbp: null, observed: false, caption: row.priceLabel, trust: null, rankGbp: row.rankGbp } : null,
    unpricedLabel: row.rankGbp != null ? null : row.priceLabel,
    venue: null,
    basePub: row.pub,
  }));
  const restaurantRows = (input.drinkList && !noCocktailPrices ? [] : input.restaurants).map<MapSplitListRow>((row) => ({
    id: row.id,
    name: row.name,
    lng: row.lng ?? Number.NaN,
    lat: row.lat ?? Number.NaN,
    group: "restaurant",
    distanceOrigin,
    distanceKm: distanceFrom(origin, row.lng ?? Number.NaN, row.lat ?? Number.NaN),
    walkMinutes: walkFrom(reader, row.lng ?? Number.NaN, row.lat ?? Number.NaN),
    price: null,
    unpricedLabel: row.priceLabel,
    venue: null,
    basePub: null,
  }));
  const cafeRows = (input.cafes ?? []).map<MapSplitListRow>((row) => ({
    id: row.id,
    name: row.name,
    lng: row.lng,
    lat: row.lat,
    group: "cafe",
    distanceOrigin,
    distanceKm: distanceFrom(origin, row.lng, row.lat),
    walkMinutes: walkFrom(reader, row.lng, row.lat),
    price: { ...NO_PRICE, figure: formatPrice(row.priceGbp), observed: true, caption: coffeePilotDrinkLabel(row.drink), rankGbp: row.priceGbp },
    unpricedLabel: null,
    venue: null,
    basePub: null,
  }));
  const pricedRows = input.drinkList ? venueRows.filter((row) => {
    return hasDrinkListPrice(row.price, input.lensPrices != null);
  }) : venueRows;
  const prices = new Map(pricedRows.flatMap((row) => {
    const value = row.price?.rankGbp ?? row.price?.bandGbp;
    return value == null ? [] : [[row.id, Math.round(value * 100)] as const];
  }));
  const selectedRows = noCocktailPrices ? venueRows : filterVenuesByDrinkMax(pricedRows, prices, input.maxDrinkPence ?? null);
  const venues = sortMapSplitListRows(selectedRows, input.sort);
  const orderedRows = pintCapPence !== null || (!input.drinkList && input.lensNoun == null && input.maxDrinkPence == null)
    ? sortMapSplitListRows([...venues, ...cafeRows, ...baseRows, ...restaurantRows], input.sort) : undefined;
  return {
    venues,
    cafes: sortMapSplitListRows(cafeRows, input.sort),
    // The unpriced groups have nothing to rank, so they are always nearest first.
    basePubs: [...baseRows].sort(byDistance),
    restaurants: [...restaurantRows].sort(byDistance),
    ...(orderedRows ? { orderedRows } : {}),
    total: selectedRows.length + cafeRows.length + baseRows.length + restaurantRows.length,
  };
}

/**
 * The rows drawn now: the groups in order, cut at `limit` rows in all, so
 * "Show more" reveals the next page without hiding a venue for good.
 */
export function pageMapSplitListGroups(
  groups: MapSplitListGroups,
  limit: number,
): MapSplitListGroups & { shown: number; more: number } {
  if (groups.orderedRows) {
    const orderedRows = groups.orderedRows.slice(0, Math.max(0, Math.floor(limit)));
    return { venues: orderedRows.filter((row) => row.group === "venue"), cafes: orderedRows.filter((row) => row.group === "cafe"), basePubs: orderedRows.filter((row) => row.group === "base"), restaurants: orderedRows.filter((row) => row.group === "restaurant"), orderedRows, total: groups.total, shown: orderedRows.length, more: groups.total - orderedRows.length };
  }
  let budget = Math.max(0, Math.floor(limit));
  const take = (rows: MapSplitListRow[]) => {
    const page = rows.slice(0, budget);
    budget -= page.length;
    return page;
  };
  const venues = take(groups.venues);
  const cafes = take(groups.cafes);
  const basePubs = take(groups.basePubs);
  const restaurants = take(groups.restaurants);
  const shown = venues.length + cafes.length + basePubs.length + restaurants.length;
  return { venues, cafes, basePubs, restaurants, total: groups.total, shown, more: groups.total - shown };
}

/**
 * What the column lists, by id: the live view while it follows the map, and
 * the view it last searched while "Search as I move the map" is off. A held
 * view still goes through every live filter, so a reader who narrows the
 * filters sees the held list narrow with them.
 */
export function mapSplitListVenues(input: {
  followMap: boolean;
  visible: readonly Venue[];
  filtered: readonly Venue[];
  heldIds: ReadonlySet<string> | null;
}): readonly Venue[] {
  if (input.followMap || input.heldIds === null) {
    const allowed = new Set(input.filtered.map((venue) => venue.id));
    return input.visible.every((venue) => allowed.has(venue.id))
      ? input.visible
      : input.visible.filter((venue) => allowed.has(venue.id));
  }
  const held = input.heldIds;
  return input.filtered.filter((venue) => held.has(venue.id));
}

/** One string for a membership, so the column can tell when the map shows something new. */
export function mapSplitListMembershipKey(ids: {
  venueIds: readonly string[];
  cafeIds?: readonly string[];
  basePubIds: readonly string[];
  restaurantIds: readonly string[];
}): string {
  return [ids.venueIds, ids.cafeIds ?? [], ids.basePubIds, ids.restaurantIds]
    .map((group) => [...group].sort().join("\u0000"))
    .join("\u0001");
}
