type ListingPack<Row> = { sourceId: string; readAt: string; rows: readonly Row[] };
type Listing = {
  venueId: string;
  sourceUrl: string;
  drinkLabel?: string;
  category?: string;
  priceSource?: string | null;
  drinkSubtype?: string;
  servingSize?: string;
  dateBasis?: string;
  observedAt?: string;
};

// Only a frozen gap read accepted below may stand as a last choice. A copy,
// a bulk row or a row any data field calls reviewed confers nothing.
const reviewedGapReads = new WeakSet<object>();

/** True only for a Guinndex gap read that listingPackRows accepted and froze. */
export function isReviewedGapRead(row: object): boolean {
  return reviewedGapReads.has(row);
}

const READ_STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/** A Guinness pint from an individual pub page read after the full snapshot.
 * The publisher may leave the contributor null. Keep the page and read date. */
function isGapRead(row: Listing, after: number, until: number): boolean {
  if ((row.priceSource !== "crowdsourced" && row.priceSource !== null) ||
      row.dateBasis !== "read" || row.drinkLabel !== "Guinness" ||
      row.servingSize !== "Pint" || (row.category !== undefined && row.category !== "beer")) return false;
  const day = row.observedAt;
  if (typeof day !== "string" || !READ_STAMP.test(day)) return false;
  const read = Date.parse(day);
  if (!(read > after && read <= until) || new Date(read).toISOString().slice(0, 19) !== day.slice(0, 19)) return false;
  if (typeof row.sourceUrl !== "string") return false;
  let url: URL;
  try {
    url = new URL(row.sourceUrl);
  } catch {
    return false;
  }
  return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.search && !url.hash &&
    /^\/pub\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(url.pathname) && url.href === row.sourceUrl;
}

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
    if (full.sourceId === "guinndex-uk" && isGapRead(row, Date.parse(full.readAt), Date.parse(partial.readAt))) {
      const reviewed = Object.freeze({ ...row });
      reviewedGapReads.add(reviewed);
      rows.push(reviewed);
      continue;
    }
    rows.push(row);
  }
  return rows;
}

/** A revisit may add a missing drink or a later dated pint on the same page.
 * A newer full region read supersedes the revisit, just as it does a pub gap. */
export function pubWatchPageAdditions<Row extends Listing>(
  full: ListingPack<Row>,
  revisit: ListingPack<Row>,
): Row[] {
  if (full.sourceId !== "pubwatch-uk" || revisit.sourceId !== full.sourceId ||
      !(Date.parse(revisit.readAt) > Date.parse(full.readAt))) return [];

  const pageKey = (row: Row) => JSON.stringify([row.venueId, row.sourceUrl]);
  const drinkKey = (row: Row) => JSON.stringify([
    pageKey(row), row.drinkLabel?.trim().toLowerCase(), row.drinkSubtype, row.servingSize,
  ]);
  const pages = new Set(full.rows.map(pageKey));
  const known = new Map<string, Row>();
  for (const row of full.rows) {
    const key = drinkKey(row);
    const prior = known.get(key);
    if (!prior || (row.observedAt ?? "") > (prior.observedAt ?? "")) known.set(key, row);
  }
  return revisit.rows.filter((row) => {
    if (!pages.has(pageKey(row)) || !row.drinkLabel?.trim()) return false;
    const day = row.observedAt;
    if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day > revisit.readAt.slice(0, 10)) return false;
    const stamp = Date.parse(day);
    if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== day) return false;
    if (row.category === "wine") {
      if (row.drinkSubtype !== "wine-red" && row.drinkSubtype !== "wine-white") return false;
    } else if (row.servingSize !== "Pint" ||
        !(row.category === "beer" || (row.category === "other" && row.drinkLabel === "Cider"))) {
      return false;
    }
    const key = drinkKey(row);
    const prior = known.get(key);
    // The bundle compares both observations. A later fetch alone cannot
    // replace a price, and wine names can span vintages or colours.
    if (prior && (row.category === "wine" || prior.category !== row.category ||
        !prior.observedAt || day <= prior.observedAt)) return false;
    known.set(key, row);
    return true;
  });
}
