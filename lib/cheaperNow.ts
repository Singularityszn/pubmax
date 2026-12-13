import type { PriceFall } from "@/lib/priceFall";

/** How many pubs the map's "Cheaper now" list shows. */
const CHEAPER_NOW_LIST_LIMIT = 5;

export type CheaperNowSignals = ReadonlyMap<string, { priceFall?: PriceFall | null }>;

export type CheaperNowRow = PriceFall & { name: string };

/**
 * The pubs in the city whose pint is cheaper now, newest Pint Drop first.
 * lib/priceFall.ts decides each claim. This only names, orders and caps them.
 */
export function cheaperNowRows(
  venues: readonly { id: string; name: string }[],
  signals: CheaperNowSignals | null,
  limit = CHEAPER_NOW_LIST_LIMIT,
): CheaperNowRow[] {
  if (!signals || signals.size === 0) return [];
  const rows: CheaperNowRow[] = [];
  for (const venue of venues) {
    const fall = signals.get(venue.id)?.priceFall;
    if (fall) rows.push({ ...fall, name: venue.name });
  }
  return rows
    .sort((a, b) => Date.parse(b.loggedAt) - Date.parse(a.loggedAt) || a.name.localeCompare(b.name))
    .slice(0, limit);
}
