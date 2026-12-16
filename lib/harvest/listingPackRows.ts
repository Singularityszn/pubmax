type ListingPack<Row> = { sourceId: string; readAt: string; rows: readonly Row[] };
type Listing = {
  venueId: string;
  sourceUrl: string;
  drinkLabel?: string;
  priceSource?: string | null;
  drinkSubtype?: string;
  servingSize?: string;
  dateBasis?: string;
};

/** A partial read only adds missing pubs until the next full read.
 * Pub Exchange and PubWatch pages can list several drinks at one pub. */
export function listingPackRows<Row extends Listing>(
  full: ListingPack<Row>,
  partial: ListingPack<Row>,
): readonly Row[] {
  if (!full.sourceId || full.sourceId !== partial.sourceId ||
      !(Date.parse(partial.readAt) > Date.parse(full.readAt))) return full.rows;

  const venues = new Set(full.rows.map((row) => row.venueId));
  const urls = new Set(full.rows.map((row) => row.sourceUrl));
  const additions = new Map<string, { url: string; drinks: Set<string> }>();
  const rows = [...full.rows];
  for (const row of partial.rows) {
    if (venues.has(row.venueId)) continue;
    // A retrieval date cannot turn a Pint Prices borough map into pub-level evidence.
    if (full.sourceId === "pubexchange-uk" && row.priceSource === "Pint Prices" && row.dateBasis === "read") continue;
    const label = row.drinkLabel?.trim().toLowerCase() ?? "";
    const drink = full.sourceId === "pubwatch-uk" ? JSON.stringify([label, row.drinkSubtype, row.servingSize]) : label;
    const prior = additions.get(row.venueId);
    if (prior) {
      if (full.sourceId !== "pubexchange-uk" && full.sourceId !== "pubwatch-uk") continue;
      if (prior.url !== row.sourceUrl || !label || prior.drinks.has(drink)) continue;
      prior.drinks.add(drink);
    } else {
      if (urls.has(row.sourceUrl)) continue;
      urls.add(row.sourceUrl);
      additions.set(row.venueId, { url: row.sourceUrl, drinks: new Set([drink]) });
    }
    rows.push(row);
  }
  return rows;
}
