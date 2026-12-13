import { isPintServingField } from "@/lib/comparablePint.mjs";
import type { Drink } from "@/lib/drinks";
import { legacyPintPriceObservedAt } from "@/lib/legacyPriceEvidence.mjs";
import { observationOrderOf, priceObservationSupersedes } from "@/lib/priceObservationDate";

// ONE PRICE PER BEER PER PUB: THE NEWEST.
//
// Two menus or two reads can list one beer at one pub at two prices. A list
// shows one line for that beer and a cheapest pick reads one figure for it.
// The same beer is the same printed name (case and spacing folded) in the same
// serving. An unrecorded beer serving is a pint, so a half stays its own line.
// A row that names no beer is not the same beer as another, so it stays.
// Newest is the row's own price date. On a tie of dates, a menu update
// beats the pint dataset, as it does when the menu overlays it. Then the
// cheaper row stands, the order `priceObservationSupersedes` gives
// `strongestBundleRow`.

type BeerLine = { name: string; servingSize: string | null | undefined; observedAt: string | null | undefined; priceGbp: number; rank: number };

function supersedes(candidate: BeerLine, held: BeerLine, now: number): boolean {
  const sameDate = observationOrderOf(candidate.observedAt, now) === observationOrderOf(held.observedAt, now);
  return sameDate && candidate.rank !== held.rank ? candidate.rank > held.rank : priceObservationSupersedes(candidate, held, now);
}

function beerKey({ name, servingSize }: BeerLine): string {
  const serving = (servingSize ?? "").trim().toLowerCase().replace(/\s+/g, "");
  const pint = serving === "" || serving === "unknown" || /^1?pt$/.test(serving) || isPintServingField(serving);
  return `${name.trim().toLowerCase().replace(/\s+/g, " ")}\0${pint ? "pint" : serving}`;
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
export function newestPintRowPrices<T extends { pint_name?: string | null; measure?: string | null; price_gbp: number | null; scraped_at_values?: string }>(
  rows: readonly T[],
  now: number = Date.now(),
): T[] {
  return newestPerBeer(rows, (row) => typeof row.price_gbp === "number"
    ? { name: row.pint_name ?? "", servingSize: row.measure, observedAt: legacyPintPriceObservedAt(row, now), priceGbp: row.price_gbp, rank: 0 }
    : null, now);
}
