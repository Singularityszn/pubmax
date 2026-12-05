import { buildMapVenueListModel, mapVenueListSortPrice, type MapVenueListModel } from "@/lib/mapVenueList";
import { mapVenueListPriceEvidence } from "@/lib/mapVenueListPrice";

export function buildPhoneMapVenueListModel(...input: Parameters<typeof buildMapVenueListModel>): MapVenueListModel {
  const [venues, center, limit, lensPrices = null, category, status, sortMode, signals = null, zoneIndex = null, maxPrice] = input;
  const model = buildMapVenueListModel(venues, center, sortMode === "cheapest" ? venues.length : limit, lensPrices, category, status, sortMode, signals, zoneIndex, maxPrice);
  const byId = new Map(venues.map((venue) => [venue.id, venue]));
  const rows = model.rows.map((row) => ({
    ...row,
    priceEvidence: mapVenueListPriceEvidence(byId.get(row.id)!, signals, lensPrices, zoneIndex, maxPrice),
  }));
  if (sortMode === "cheapest") {
    rows.sort((left, right) => {
      const leftPrice = mapVenueListSortPrice(byId.get(left.id)!, lensPrices, signals, zoneIndex, maxPrice);
      const rightPrice = mapVenueListSortPrice(byId.get(right.id)!, lensPrices, signals, zoneIndex, maxPrice);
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
  const limitedRows = sortMode === "cheapest" && limit !== undefined
    ? rows.slice(0, Math.max(0, Math.floor(limit)))
    : rows;
  return { ...model, rows: limitedRows, shown: limitedRows.length, truncated: model.total > limitedRows.length };
}
