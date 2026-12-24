import { buildMapVenueListModel, mapVenueListPintAnchor, mapVenueListPintFigure, mapVenueListPintIsObserved, mapVenueListSortPrice, type MapVenueListModel, type MapVenueListVenueSignals } from "@/lib/mapVenueList";
import type { CoffeePilotListRow } from "@/lib/coffeePilot";
import { drinkNounInSentence } from "@/lib/drinkBrands";
import { formatGbp } from "@/lib/formatGbp";
import { haversineKm } from "@/lib/haversine";
import { mapVenueListPriceEvidence } from "@/lib/mapVenueListPrice";
import { filterVenuesByDrinkMax } from "@/lib/pourBudgetFilter";
import { hasDrinkListPrice, type DrinkListOptions, type DrinkListPrice } from "@/lib/mapDrinkList";
import type { CategoryPriceIndexStatus, MapLensPrice } from "@/lib/mapExperienceLens";
import { NO_PINT_PRICE_CAP } from "@/lib/pintPriceCapValue";
import { venueKindLabel } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

export type PhoneDrinkListOptions = DrinkListOptions & {
  /** The order the reader sees. Without one, a drink list is cheapest first. */
  sort?: "nearest" | "cheapest";
};
export type PhoneMapVenueListInput = [...Parameters<typeof buildMapVenueListModel>, PhoneDrinkListOptions?, (readonly CoffeePilotListRow[] | null)?];

/**
 * List view under the coffee lens: the pilot cafes in view lead, at the figure
 * and drink their pins print (lib/coffeePilot.ts), merged into the list's own order.
 */
export function withCoffeePilotRows(
  model: MapVenueListModel,
  cafes: readonly CoffeePilotListRow[] | null | undefined,
  center: [number, number] | null,
  nearest = false,
): MapVenueListModel {
  if (!cafes || cafes.length === 0) return model;
  const rows: MapVenueListModel["rows"] = cafes.map((cafe) => {
    const priceLabel = `${formatGbp(cafe.priceGbp)} ${cafe.drink}`;
    return {
      id: cafe.id,
      name: cafe.name,
      kind: "cafe",
      typeLabel: venueKindLabel("cafe"),
      priceLabel,
      anchor: null,
      priceEvidence: { priceGbp: cafe.priceGbp, priceLabel },
      rankGbp: cafe.priceGbp,
      ...(center ? { distanceKm: haversineKm(center, [cafe.lng, cafe.lat]) } : {}),
    };
  });
  // One order for cafes and pubs together. A stable sort keeps the pub list's own tie-breaks.
  const merged = [...rows, ...model.rows].sort(nearest
    ? (left, right) => (left.distanceKm ?? Infinity) - (right.distanceKm ?? Infinity)
    : (left, right) => (left.rankGbp ?? Infinity) - (right.rankGbp ?? Infinity));
  const next: MapVenueListModel = { ...model, rows: merged, total: model.total + rows.length, shown: model.shown + rows.length };
  delete next.emptyMessage;
  return next;
}

export function buildPhoneMapVenueListModel(
  venues: Venue[],
  center: [number, number] | null,
  limit?: number,
  lensPrices: ReadonlyMap<string, MapLensPrice> | null = null,
  category = "this view",
  status: CategoryPriceIndexStatus = "ready",
  sortMode: "nearest" | "cheapest" = "nearest",
  signals: MapVenueListVenueSignals | null = null,
  zoneIndex: ZonePintIndex | null = null,
  maxPrice = NO_PINT_PRICE_CAP,
  drinkListOptions?: PhoneDrinkListOptions,
): MapVenueListModel {
  const pricedVenues = drinkListOptions
    ? filterPhoneDrinkRows(venues, lensPrices, signals, zoneIndex, maxPrice, drinkListOptions.maxDrinkPence)
    : venues;
  const noCocktailPrices = drinkListOptions?.noun.toLowerCase() === "cocktail" &&
    status === "ready" && lensPrices !== null && !venues.some((venue) => lensPrices.has(venue.id));
  const selectedVenues = noCocktailPrices ? venues : pricedVenues;
  const effectiveSort = drinkListOptions ? drinkListOptions.sort ?? "cheapest" : sortMode;
  const model = buildMapVenueListModel(selectedVenues, center, effectiveSort === "cheapest" ? selectedVenues.length : limit, lensPrices, category, status, effectiveSort, signals, zoneIndex, maxPrice);
  const byId = new Map(venues.map((venue) => [venue.id, venue]));
  const rows = model.rows.map((row) => ({
    ...row,
    priceEvidence: lensPrices === null
      ? row.pintFigure == null ? null : { priceGbp: row.pintFigure, priceLabel: row.anchor ? `${row.anchor.label} · ${formatGbp(row.pintFigure)}` : formatGbp(row.pintFigure) }
      : mapVenueListPriceEvidence(byId.get(row.id)!, signals, lensPrices, zoneIndex, maxPrice),
  }));
  if (effectiveSort === "cheapest") {
    rows.sort((left, right) => {
      const leftPrice = left.rankGbp ?? null;
      const rightPrice = right.rankGbp ?? null;
      if (leftPrice === null && rightPrice !== null) return 1;
      if (rightPrice === null && leftPrice !== null) return -1;
      if (leftPrice === null || rightPrice === null) {
        return Number(!left.priceEvidence) - Number(!right.priceEvidence) ||
          (left.distanceKm ?? Number.POSITIVE_INFINITY) - (right.distanceKm ?? Number.POSITIVE_INFINITY) ||
          left.name.localeCompare(right.name) || left.id.localeCompare(right.id);
      }
      return leftPrice - rightPrice ||
        (left.distanceKm ?? Number.POSITIVE_INFINITY) - (right.distanceKm ?? Number.POSITIVE_INFINITY) ||
        left.name.localeCompare(right.name) || left.id.localeCompare(right.id);
    });
  }
  const limitedRows = effectiveSort === "cheapest" && limit !== undefined
    ? rows.slice(0, Math.max(0, Math.floor(limit)))
    : rows;
  return {
    ...model,
    nonPintLens: !noCocktailPrices && model.nonPintLens,
    uncappedPints: !drinkListOptions && lensPrices === null && category === "this view" && maxPrice === NO_PINT_PRICE_CAP,
    rows: limitedRows,
    shown: limitedRows.length,
    truncated: model.total > limitedRows.length,
    ...(drinkListOptions ? {
      drinkList: !noCocktailPrices,
      drinkSort: drinkListOptions.sort,
      pintCapPence: lensPrices === null && drinkListOptions.noun === "pint" ? drinkListOptions.maxDrinkPence : null,
      ...(limitedRows.length === 0 ? {
        emptyMessage: status === "ready"
          ? `No ${drinkNounInSentence(drinkListOptions.noun)} prices in view.`
          : model.coverageNote ?? "Loading…",
      } : {}),
    } : {}),
  };
}

function filterPhoneDrinkRows(
  venues: Venue[],
  lensPrices: ReadonlyMap<string, MapLensPrice> | null,
  signals: MapVenueListVenueSignals | null,
  zoneIndex: ZonePintIndex | null,
  maxPrice: number,
  maxDrinkPence: number | null,
): Venue[] {
  const prices = new Map<string, number>();
  const pricedVenues = venues.filter((venue) => {
    const rankGbp = mapVenueListSortPrice(venue, lensPrices, signals, zoneIndex, maxPrice);
    const figureGbp = lensPrices === null
      ? mapVenueListPintFigure(venue, signals, zoneIndex, maxPrice)
      : lensPrices.get(venue.id)?.priceGbp ?? null;
    const price: DrinkListPrice = {
      rankGbp,
      figure: figureGbp === null ? null : String(figureGbp),
      bandGbp: figureGbp,
      observed: lensPrices !== null || mapVenueListPintIsObserved(venue, signals, zoneIndex),
      anchor: lensPrices === null ? mapVenueListPintAnchor(venue, signals) : undefined,
    };
    if (!hasDrinkListPrice(price, lensPrices !== null)) return false;
    const pricePence = Math.round((rankGbp ?? figureGbp!) * 100);
    prices.set(venue.id, pricePence);
    return true;
  });
  return filterVenuesByDrinkMax(pricedVenues, prices, maxDrinkPence);
}
