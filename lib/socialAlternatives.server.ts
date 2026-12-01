import "server-only";

import { getCity } from "@/lib/cities";
import { readAllDrinkPriceUpdates } from "@/lib/priceUpdates.server";
import { buildSocialAlternatives, prepareSocialAlternatives, type SocialAlternatives } from "@/lib/socialAlternatives";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { getUkNationalPubCatalog } from "@/lib/ukNationalPubSearch.server";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { getPricedVenues } from "@/lib/venuePriceIndex";
import { verifiedClosedOsmRefs } from "@/lib/verifiedClosedPubs";

let prepared: {
  venues: Awaited<ReturnType<typeof getPricedVenues>>;
  london: NonNullable<Awaited<ReturnType<typeof readCityVenueIndex>>>;
  bundle: Awaited<ReturnType<typeof ukPriceBundleRowsByVenue>>["byVenue"];
  closures: ReadonlySet<string>;
  project: ReturnType<typeof prepareSocialAlternatives>;
} | undefined;

/** Read bundled public price data. This never reads a session or Social store. */
export async function loadSocialAlternatives(): Promise<SocialAlternatives> {
  const [venues, updates, bundle, london] = await Promise.all([
    getPricedVenues().catch(() => []), readAllDrinkPriceUpdates(), ukPriceBundleRowsByVenue(), readCityVenueIndex(getCity("london")),
  ]);
  if (!london || bundle.status === "unavailable" || venues.length === 0) {
    return buildSocialAlternatives([], null);
  }
  const closures = verifiedClosedOsmRefs();
  if (prepared?.venues === venues && prepared.london === london &&
      prepared.bundle === bundle.byVenue && prepared.closures === closures) {
    return prepared.project(updates, Date.now());
  }
  const catalog = getUkNationalPubCatalog();
  if (catalog.status !== "ready") {
    return buildSocialAlternatives([], null);
  }
  const identities: Parameters<typeof buildSocialAlternatives>[0][number][] = [...venues];
  const knownIds = new Set(venues.map((venue) => venue.id));
  for (const { venue } of london.values()) {
    if (knownIds.has(venue.id)) continue;
    identities.push({ ...venue, address: "", latitude: venue.lat, longitude: venue.lng, prices: [] });
    knownIds.add(venue.id);
  }
  for (const pub of catalog.pubs) {
    if (pub.closed || knownIds.has(pub.id) || !bundle.byVenue.has(pub.id)) continue;
    identities.push({ ...pub, kind: "pub", latitude: pub.lat, longitude: pub.lng, prices: [] });
  }
  const project = prepareSocialAlternatives(identities, [...bundle.byVenue.values()].flat());
  prepared = { venues, london, bundle: bundle.byVenue, closures, project };
  return project(updates, Date.now());
}
