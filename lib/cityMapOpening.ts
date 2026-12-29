import type { CityId } from "@/lib/cities";
import { formatPinPriceLabel } from "@/lib/formatGbp";
import { openingCameraFor } from "@/lib/mapOpeningPreview";
import { openingPreviewDiscs } from "@/lib/mapOpeningPreviewDiscs";
import { openingPricedVenues } from "@/lib/mapOpeningPricedVenues";
import type { SlimVenue } from "@/lib/venuesSlim";

/** The price a pub's own row records, with its drink and its source, or null. */
function recordedPrice(row: SlimVenue | undefined) {
  const price = row?.cheapestPrice;
  const drink = row?.cheapestPint?.trim();
  const source = row?.priceSource?.trim();
  if (typeof price !== "number" || !drink || !source) return null;
  return { figure: formatPinPriceLabel(price), drink, source, date: row?.priceObservedAt ?? null };
}

/**
 * What a city map document draws before the engine, from the one file that
 * city's first frame reads. A figure is shown only when its pub's own row
 * records that price with its drink and its source.
 */
export function cityMapOpeningLayers(cityId: CityId, rows: readonly SlimVenue[]) {
  const camera = openingCameraFor(cityId);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const earlyVenues = openingPricedVenues(rows, (id) => recordedPrice(byId.get(id)) !== null, camera).flatMap((pin) => {
    const price = recordedPrice(byId.get(pin.id));
    return price?.figure === pin.figure ? [{ ...pin, drink: price.drink, source: price.source, date: price.date }] : [];
  });
  return { discs: openingPreviewDiscs(rows, camera), ground: null, earlyVenues };
}
