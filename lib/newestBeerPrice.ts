import { isPintServingField } from "@/lib/comparablePint.mjs";
import { hasIrishPintSize } from "@/lib/priceRowEligibility.mjs";
import type { Drink } from "@/lib/drinks";
import { legacyPintPriceObservedAt, legacyPriceSeenAtPub } from "@/lib/legacyPriceEvidence.mjs";
import { observationOrderOf } from "@/lib/priceObservationDate";

// ONE PRICE PER BEER PER PUB: THE NEWEST.
//
// Two menus or two reads can list one beer at one pub at two prices. A list
// shows one line for that beer and a cheapest pick reads one figure for it.
// The same beer is the same printed name (case and spacing folded) in the same
// serving. An unrecorded beer serving is a pint, so a half stays its own line.
// A row that names no beer is not the same beer as another, so it stays.
// Newest is the row's own price date. On a tie of dates, the stronger
// evidence stands: a menu update beats the pint dataset, as it does when the
// menu overlays it, and a pint row the pub's own page showed beats one read
// only off the price site's borough map. On a full tie the dearer row stands,
// so no list shows a pint cheaper than its evidence supports. A price never
// wins because it is cheaper.

type BeerLine = { name: string; servingSize: string | null | undefined; observedAt: string | null | undefined; priceGbp: number; rank: number };

function supersedes(candidate: BeerLine, held: BeerLine, now: number): boolean {
  const candidateOrder = observationOrderOf(candidate.observedAt, now);
  const heldOrder = observationOrderOf(held.observedAt, now);
  if (candidateOrder !== heldOrder) return candidateOrder > heldOrder;
  return candidate.rank !== held.rank ? candidate.rank > held.rank : candidate.priceGbp > held.priceGbp;
}

function beerKey({ name, servingSize }: Pick<BeerLine, "name" | "servingSize">): string {
  const serving = (servingSize ?? "").trim().toLowerCase().replace(/\s+/g, "");
  const pint = serving === "" || serving === "unknown" || /^1?pt$/.test(serving) || isPintServingField(serving);
  return `${name.trim().toLowerCase().replace(/\s+/g, " ")}\0${pint ? "pint" : serving}`;
}

/** Keep historical votes under their original menu and serving identifiers. */
export type IrishPintRatings = {
  /** An absent value uses the current serving. Null preserves an unsized rating. */
  pintRatingSize?: string | null;
  /** Older listed copies of a single receipt can have their own ratings. */
  pintRatingCopies?: Pick<Drink, "id" | "name">[];
};

export function printedIrishPintName(label: string) {
  return label.trim().replace(/^(?:pt\.?|pint(?: of)?)\s+/i, "")
    .replace(/\s*\((?:pint|pt\.?)\)$/i, "").trim();
}

/** Resolve aliases for search and menu selection. A selected menu can still contain both beers. */
export function irishPintName(label: string) {
  const name = irishMenuProduct(label);
  return /^coors\s+light$/i.test(name) ? "Coors" : name;
}

// The cheapest-pint comparison runs after menu selection. It must preserve
// distinct products even when one is a search fallback for the other.
function irishMenuProduct(label: string) {
  const name = printedIrishPintName(label);
  // These full draught names also have shorter directory entries. Match only
  // whole labels so a different beer, cider or zero version keeps its own price.
  if (/^heineken lager$/i.test(name)) return "Heineken";
  if (/^hop house 13 lager$/i.test(name)) return "Hop House 13";
  if (/^beamish irish stout$/i.test(name)) return "Beamish";
  if (/^rockshore(?: (?:irish )?lager)?$/i.test(name)) return "Rockshore Lager";
  return /^smithwick[’']?s(?: red ale)?$/i.test(name) ? "Smithwick's" : name || label;
}

/** The pin compares the same Irish beer as the menu. Keep the original serving for display and ratings. */
export function irishBeerPintKey(row: { venueId: string; category: string; drinkLabel?: string; servingSize?: string }) {
  const pint = hasIrishPintSize(row) || (row.venueId?.startsWith("venue-ie-") && isPintServingField(row.servingSize));
  return row.category === "beer" && row.drinkLabel?.trim() && pint
    ? beerKey({ name: irishMenuProduct(row.drinkLabel), servingSize: "pint" })
    : undefined;
}

function newestPerBeer<T>(rows: readonly T[], lineOf: (row: T) => BeerLine | null, now: number): T[] {
  const namedLine = (row: T) => {
    const line = lineOf(row);
    return line && line.name.trim() && !isPintServingField(line.name) ? line : null;
  };
  const newest = new Map<string, { row: T; line: BeerLine }>();
  for (const row of rows) {
    const line = namedLine(row);
    if (!line) continue;
    const key = beerKey(line);
    const held = newest.get(key);
    if (!held || supersedes(line, held.line, now)) newest.set(key, { row, line });
  }
  const kept = new Set([...newest.values()].map(({ row }) => row));
  return rows.filter((row) => kept.has(row) || namedLine(row) === null);
}

/** A pub's menu with one line per beer. Other drinks pass through. */
export function newestMenuBeerPrices(menu: readonly Drink[], now: number = Date.now()): Drink[] {
  return newestPerBeer(menu, (drink) => drink.category === "beer" && Number.isFinite(drink.priceGbp)
    ? { name: drink.name, servingSize: drink.servingSize, observedAt: drink.provenance.observedAt, priceGbp: drink.priceGbp, rank: drink.provenance.lane === "drink-price-update" ? 1 : 0 }
    : null, now);
}

/** A pub's pint-dataset rows with one row per beer. An unpriced row passes through. */
export function newestPintRowPrices<T extends {
  pint_name?: string | null;
  measure?: string | null;
  price_gbp: number | null;
  scraped_at_values?: string;
  has_individual_pub_page_row?: boolean | null;
  data_quality_notes?: string | null;
  pub_url?: string | null;
}>(
  rows: readonly T[],
  now: number = Date.now(),
): T[] {
  return newestPerBeer(rows, (row) => typeof row.price_gbp === "number"
    ? { name: row.pint_name ?? "", servingSize: row.measure, observedAt: legacyPintPriceObservedAt(row, now), priceGbp: row.price_gbp, rank: legacyPriceSeenAtPub(row) ? 1 : 0 }
    : null, now);
}
