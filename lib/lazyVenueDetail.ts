import type { Venue } from "@/lib/venues";
import type { VenueBundlePrices } from "@/lib/venuePriceLane";

// Only the slim payload knows whether the price bundle records a pint here.
function recordedPintStamp(pin: Venue, detail: Venue): Pick<Venue, "hasRecordedPrice"> | null {
  return detail.hasRecordedPrice === undefined && pin.hasRecordedPrice !== undefined
    ? { hasRecordedPrice: pin.hasRecordedPrice }
    : null;
}

export function mergeLazyDetailPins(slimPins: Venue[], detailById: Map<string, Venue>): Venue[] {
  const seen = new Set<string>();
  const merged = slimPins.map((pin) => {
    seen.add(pin.id);
    const detail = detailById.get(pin.id);
    if (!detail) return pin;
    // Detail artifacts can lack the pin's fare zone and price read day.
    // Preserve them for zone comparisons and pinPriceAging. An unpriced
    // detail also needs the pin's complete listing evidence, because its
    // legacy rows cannot supply the listing's drink, measure or publisher.
    // The slim builder carries sourced features before a detail request. Keep
    // those same facts when opening a pub, so its filter membership stays put.
    const featureHints = pin.filterHints?.outdoorSeating || pin.filterHints?.beerGardenSource || pin.filterHints?.liveSportsSource || pin.filterHints?.dogsWelcome || pin.filterHints?.amenities.liveSports || pin.filterHints?.amenities.darts || pin.filterHints?.amenities.pool
      ? { ...pin.filterHints, ...detail.filterHints,
          amenities: { ...pin.filterHints.amenities, ...detail.filterHints?.amenities,
            liveSports: pin.filterHints.amenities.liveSports,
            darts: pin.filterHints.amenities.darts,
            pool: pin.filterHints.amenities.pool },
          ...(pin.filterHints.liveSportsSource ? { liveSportsSource: pin.filterHints.liveSportsSource } : {}),
          ...(pin.filterHints.dogsWelcome ? { dogsWelcome: pin.filterHints.dogsWelcome } : {}),
          ...(pin.filterHints.outdoorSeating ? { outdoorSeating: pin.filterHints.outdoorSeating } : {}),
          ...(pin.filterHints.beerGardenSource ? { beerGardenSource: pin.filterHints.beerGardenSource,
            amenities: { ...pin.filterHints.amenities, ...detail.filterHints?.amenities, beerGarden: true } } : {}),
        }
      : undefined;
    const pinBundle = (pin as Venue & { bundlePrices?: VenueBundlePrices }).bundlePrices;
    const detailBundle = (detail as Venue & { bundlePrices?: VenueBundlePrices }).bundlePrices;
    const bundle = pinBundle ? { bundlePrices: { ...pinBundle, ...detailBundle } } : {};
    // The slim seam expired this figure (lib/slimPayload.ts). A detail row
    // holding the same figure may not bring it back as the pub's price.
    const expired = pin.oldListedPrice && detail.cheapestPrice === pin.oldListedPrice.priceGbp
      ? { cheapestPrice: null, oldListedPrice: pin.oldListedPrice }
      : null;
    const carried: Partial<Pick<Venue, "zone" | "cheapestPrice" | "cheapestPint" | "measure" | "priceSource" | "priceObservedAt" | "filterHints" | "fairPint" | "oldListedPrice" | "hasRecordedPrice">> = {
      ...(pin.fairPint ? { fairPint: pin.fairPint } : {}),
      ...recordedPintStamp(pin, detail),
      ...(featureHints ? { filterHints: featureHints } : {}),
      ...(detail.zone === undefined && pin.zone !== undefined ? { zone: pin.zone } : {}),
      ...(detail.priceObservedAt === undefined && pin.priceObservedAt !== undefined
        ? { priceObservedAt: pin.priceObservedAt }
        : {}),
      ...(detail.cheapestPrice === null && pin.cheapestPrice !== null
        ? { cheapestPrice: pin.cheapestPrice, cheapestPint: pin.cheapestPint,
            measure: pin.measure, priceSource: pin.priceSource, priceObservedAt: pin.priceObservedAt }
        : {}),
      ...expired,
    };
    return Object.keys(carried).length > 0 || pinBundle ? { ...detail, ...carried, ...bundle } : detail;
  });

  // A retired pub is answered by id for a stored reference and is never a pin,
  // so it joins no nearby, search or filter set either.
  for (const [id, venue] of detailById) {
    if (!seen.has(id) && !venue.retired) merged.push(venue);
  }

  return merged;
}
