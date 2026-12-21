import { haversineMeters } from "@/lib/greatCircle.mjs";
import archive from "@/data/pub_page_pint_prices.json";
import links from "@/data/uk_prices/pint_archive_links.json";

// The owner confirmed reuse of the saved July pub pages on 16 December 2026.
// This descriptor stays outside the live harvest registry. No fetcher receives it.
export const PINT_PRICE_ARCHIVE = Object.freeze({
  sourceId: "pint-prices-july-archive",
  publisher: "Pint Prices",
  url: "https://www.pint-prices.com/",
  access: { allowed: true },
} as const);

// The generic listing reader only accepts immutable rows produced here.
// Copying the descriptor onto arbitrary rows must confer no archive permission.
const reviewed = new WeakSet<object>();

export function isArchivedPint(row: object): boolean {
  return reviewed.has(row);
}

type Pub = { osmId: string; name: string; postcode: string | null; lat: number; lng: number };

type DrinkVenue = Pub & { kind: string; amenity: string; address: string | null };

/** Recheck the exact individual listing and venue binding. The archive records
 * a pint leaderboard position and a read date. It has no printed volume. */
export function archiveListings(pubs: readonly Pub[], drinkVenues: readonly DrinkVenue[] = []) {
  const byId = new Map(pubs.map((pub) => [pub.osmId, pub]));
  return links.flatMap((link) => {
    let pub = byId.get(link.osmId);
    // Only an individually reviewed bar can use the wider snapshot. A duplicate
    // identity or a change of venue type requires a new review.
    if (link.barAddress) {
      if (pub) return [];
      const matches = drinkVenues.filter((venue) => venue.osmId === link.osmId);
      const bar = matches[0];
      if (matches.length !== 1 || !bar || bar.kind !== "bar" || bar.amenity !== "bar" || bar.address !== link.barAddress) return [];
      pub = bar;
    }
    if (!pub || pub.name !== link.venueName || pub.postcode !== link.postcode) return [];
    const row = archive.find((r) => r.pub_url === link.sourceUrl && r.pint_name === link.drinkLabel
      && r.price_gbp === link.priceGbp && r.scraped_at === "2026-07-03T23:10:47+00:00");
    if (!row || !row.pub_url.startsWith(PINT_PRICE_ARCHIVE.url + "pub/") || !(Number(row.pint_position_for_pub) > 0)) return [];
    if (link.barAddress && (row.address !== link.archiveAddress || row.pub_name !== pub.name)) return [];
    if (!(haversineMeters(pub.lat, pub.lng, Number(row.latitude), Number(row.longitude)) <= 20)) return [];
    const listed = Object.freeze({
      venueId: "venue-uk-" + pub.osmId[0] + pub.osmId.split("/")[1],
      venueName: pub.name,
      category: "beer",
      sourceUrl: row.pub_url,
      drinkLabel: row.pint_name,
      priceGbp: row.price_gbp,
      observedAt: row.scraped_at,
      dateBasis: "read",
      priceSource: PINT_PRICE_ARCHIVE.publisher,
    });
    reviewed.add(listed);
    return [listed];
  });
}
