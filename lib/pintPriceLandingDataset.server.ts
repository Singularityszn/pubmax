import "server-only";

import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { applyListedPint } from "@/lib/slimListedPints";
import { BUNDLE_DEFAULT_CATEGORY } from "@/lib/ukPriceBundle";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import { getPricedVenues } from "@/lib/venuePriceIndex";
import type { Venue } from "@/lib/venues";

// The governed landing pages read the SAME per-instance grouped index every
// other priced surface reads (#1049 moved /pubs onto it for this reason). A
// second loader over `public/data/pint_prices_app_dataset.json` would re-parse
// 6.7 MB on every page render, metadata read, OG card and sitemap request.
//
// Each venue carries the listed pint its own pub page publishes, through the
// rule the map pin and the venue API use. Without it a guide ranks an older
// row than the pub it links to. An unreadable bundle is not cached, because
// the pub page then falls back to the same older row.

let published: { source: Venue[]; venues: Venue[] } | null = null;

/** Degrades to an empty list, so a page says "no rows" rather than 500ing. */
export async function loadPintPriceLandingVenues(): Promise<Venue[]> {
  const venues = await getPricedVenues().catch(() => []);
  if (published?.source === venues) return published.venues;
  if (venues.length === 0) return venues;
  const bundle = await ukPriceBundleReader().catch(() => null);
  // Another guide can finish the same list while this request waits for the bundle.
  if (published?.source === venues) return published.venues;
  if (!bundle || bundle.status === "unavailable") return venues;
  const now = Date.now();
  const listed = venues.map((venue) => {
    const { listed } = runtimeBundlePricesForCategory(bundle.rowsFor(venue.id), BUNDLE_DEFAULT_CATEGORY, now);
    const copy = { ...venue };
    return applyListedPint(copy, listed, now) ? copy : venue;
  });
  published = { source: venues, venues: listed };
  return listed;
}

/**
 * The sitemap's read, which FAILS LOUD. A silently shrunken sitemap is a
 * deindexing hazard: a 200 that dropped every URL reads to a crawler as pages
 * removed, while a 500 leaves the last-known-good sitemap in place.
 */
export async function loadPintPriceLandingVenuesOrThrow(): Promise<Venue[]> {
  const venues = await loadPintPriceLandingVenues();
  if (venues.length === 0) {
    throw new Error(
      "sitemap: grouped venue set is empty - refusing to publish a truncated sitemap",
    );
  }
  return venues;
}
