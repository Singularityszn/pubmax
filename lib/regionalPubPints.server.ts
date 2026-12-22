import "server-only";

import { listEnabledCities, type CityId } from "@/lib/cities";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { ledgerPublishedPrice } from "@/lib/ledgerPublishedPrice";
import { londonDayKey } from "@/lib/londonHour";
import { runtimeBundlePricesForCategory, runtimePintBundleRows } from "@/lib/runtimeBundlePrices";
import { slimVenueToPin } from "@/lib/slimPins";
import { BUNDLE_DEFAULT_CATEGORY, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { VenueListedPint } from "@/lib/venueListedPint";
import type { Venue } from "@/lib/venues";
import { confirmedPubClosure, isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

type RegionalPubPint = VenueListedPint & {
  id: string;
  name: string;
  observedOn: string;
};

export type RegionalPints = {
  city: CityId;
  displayName: string;
  pubs: readonly RegionalPubPint[];
};

/** One priced regional pub: its published pint, its pin and its listed beer rows at a pint serving. */
type RegionalPub = {
  pint: RegionalPubPint;
  venue: Venue;
  pintRows: UkPriceBundleRow[];
};

export type RegionalPubs = { city: CityId; displayName: string; pubs: RegionalPub[] };

/** The window every regional cheapest, average and median outside London reads. The Pint Index keeps its own 30 days. */
export const REGIONAL_PRICE_WINDOW_DAYS = 90;

/** The first London day inside a window of `days` that ends today, today included across clock changes. */
export function regionalWindowFirstDay(now: number, days: number): string {
  return new Date(Date.parse(londonDayKey(now)) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
}

// Regional detail pages use the slim pin and the UK bundle. A map estimate
// cannot supply a published pint. An unreadable pack is not an empty city.
export async function readRegionalPubs({
  now = Date.now(),
  days,
}: { now?: number; days?: number } = {}): Promise<RegionalPubs[] | null> {
  const cities = listEnabledCities().filter(({ id }) => id !== "london");
  const [reader, aliases, indexes] = await Promise.all([
    ukPriceBundleReader(),
    loadVenueAliasResolver({ joined: false }),
    Promise.all(cities.map(readCityVenueIndex)),
  ]);
  if (reader.status === "unavailable" || aliases.status !== "ready") return null;

  const today = londonDayKey(now);
  const firstDay = days === undefined ? null : regionalWindowFirstDay(now, days);
  const regions: RegionalPubs[] = [];
  for (const [i, city] of cities.entries()) {
    const index = indexes[i];
    if (!index?.size) return null;
    const pubs: RegionalPub[] = [];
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
      const pintRows = runtimePintBundleRows(rows).filter((row) =>
        row.category === BUNDLE_DEFAULT_CATEGORY && row.standing === "listed" && Boolean(row.drinkLabel?.trim()),
      );
      pubs.push({ pint: { ...pint, id, name: venue.name, observedOn: pint.observedOn }, venue, pintRows });
    }
    if (pubs.length) {
      pubs.sort(({ pint: a }, { pint: b }) =>
        b.observedOn.localeCompare(a.observedOn) || a.name.localeCompare(b.name, "en-GB") || a.id.localeCompare(b.id),
      );
      regions.push({ city: city.id, displayName: city.displayName, pubs });
    }
  }
  return regions;
}

async function regionalPubPints(options: { now?: number; days?: number }): Promise<RegionalPints[] | null> {
  const regions = await readRegionalPubs(options);
  return regions?.map(({ city, displayName, pubs }) => ({ city, displayName, pubs: pubs.map(({ pint }) => pint) })) ?? null;
}

// The prices ship with the deploy, so today's answer is worked out once per server.
// The window turns at London midnight and a closure at UTC midnight, so both days
// key it. A read that failed is asked again.
let todaysPints = { days: "", byWindow: new Map<number | undefined, Promise<readonly RegionalPints[] | null>>() };

export async function loadRegionalPubPints(options: { now?: number; days?: number } = {}): Promise<readonly RegionalPints[] | null> {
  if (options.now !== undefined) return regionalPubPints(options);
  const now = Date.now();
  const days = `${londonDayKey(now)} ${new Date(now).toISOString().slice(0, 10)}`;
  if (todaysPints.days !== days) todaysPints = { days, byWindow: new Map() };
  const { byWindow } = todaysPints;
  const known = byWindow.get(options.days);
  if (known) return known;
  const pending = regionalPubPints({ ...options, now });
  byWindow.set(options.days, pending);
  const forget = () => { byWindow.delete(options.days); };
  void pending.then((pints) => { if (!pints) forget(); }, forget);
  return pending;
}
