import "server-only";

import { listEnabledCities, type CityId } from "@/lib/cities";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { ledgerPublishedPrice } from "@/lib/ledgerPublishedPrice";
import { londonDayKey } from "@/lib/londonHour";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { slimVenueToPin } from "@/lib/slimPins";
import { BUNDLE_DEFAULT_CATEGORY } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { VenueListedPint } from "@/lib/venueListedPint";
import { confirmedPubClosure, isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

type RegionalPubPint = VenueListedPint & {
  id: string;
  name: string;
  observedOn: string;
};

export type RegionalPints = {
  city: CityId;
  displayName: string;
  pubs: RegionalPubPint[];
};

// Regional detail pages use the slim pin and the UK bundle. A map estimate
// cannot supply a published pint. An unreadable pack is not an empty city.
export async function loadRegionalPubPints({
  now = Date.now(),
  days,
}: { now?: number; days?: number } = {}): Promise<RegionalPints[] | null> {
  const cities = listEnabledCities().filter(({ id }) => id !== "london");
  const [reader, aliases, indexes] = await Promise.all([
    ukPriceBundleReader(),
    loadVenueAliasResolver(),
    Promise.all(cities.map(readCityVenueIndex)),
  ]);
  if (reader.status === "unavailable" || aliases.status !== "ready") return null;

  const today = londonDayKey(now);
  // Subtract calendar days from the London day key, including today even across clock changes.
  const firstDay = days === undefined ? null
    : new Date(Date.parse(today) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const regions: RegionalPints[] = [];
  for (const [i, city] of cities.entries()) {
    const index = indexes[i];
    if (!index?.size) return null;
    const pubs: RegionalPubPint[] = [];
    for (const [id, { slimVenue }] of index) {
      if (cityIdFromVenueId(id) !== city.id || aliases.canonical(id) !== id || aliases.retired(id)) continue;
      const rows = reader.rowsFor(id);
      if (!rows.length || isVerifiedClosedVenue(id) || confirmedPubClosure(id)) continue;
      const venue = slimVenueToPin(slimVenue);
      if (!isPublicRankablePub(venue)) continue;
      const bundle = runtimeBundlePricesForCategory(rows, BUNDLE_DEFAULT_CATEGORY, now);
      const { publishedPint: pint } = ledgerPublishedPrice({ ...venue, sourcedPrice: null }, bundle);
      if (!pint?.observedOn || pint.observedOn > today || !pint.publisher?.url) continue;
      if (firstDay && pint.observedOn < firstDay) continue;
      pubs.push({ ...pint, id, name: venue.name, observedOn: pint.observedOn });
    }
    if (pubs.length) {
      pubs.sort((a, b) =>
        b.observedOn.localeCompare(a.observedOn) || a.name.localeCompare(b.name, "en-GB") || a.id.localeCompare(b.id),
      );
      regions.push({ city: city.id, displayName: city.displayName, pubs });
    }
  }
  return regions;
}
