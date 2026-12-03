import { buildMapVenueListModel, type MapVenueListModel } from "@/lib/mapVenueList";
import { mapVenueListPriceEvidence } from "@/lib/mapVenueListPrice";

export function buildPhoneMapVenueListModel(...input: Parameters<typeof buildMapVenueListModel>): MapVenueListModel {
  const model = buildMapVenueListModel(...input);
  const [venues, , , lensPrices = null, , , , signals = null, zoneIndex = null, maxPrice] = input;
  const byId = new Map(venues.map((venue) => [venue.id, venue]));
  return {
    ...model,
    rows: model.rows.map((row) => ({
      ...row,
      priceEvidence: mapVenueListPriceEvidence(byId.get(row.id)!, signals, lensPrices, zoneIndex, maxPrice),
    })),
  };
}
