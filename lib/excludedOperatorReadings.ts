import { contradictsLowNo } from "@/lib/nonAlcoholicDrinks";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

/**
 * The 2026-12-02 read of each of these menus states none of the lines the
 * 2026-09-21 read wrote, so that older reading no longer publishes.
 */
const GREENE_KING_SUPERSEDED_READ_DAY = "2026-09-21";
const GREENE_KING_REREAD_MENUS = new Set([
  "https://www.greeneking.co.uk/pubs/greater-london/anchor-bankside/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/bag-o-nails/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/blue-posts/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/crown/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/goat-tavern/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/golden-lion-st-james-s/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/kings-head/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/lamb-and-flag/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/leicester-arms/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/museum-tavern/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/plumbers-arms/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/prospect-of-whitby/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/punch-and-judy/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/rising-sun/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/rutland-arms/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/salisbury/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/sawyers-arms/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/shakespeares-head/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/ship/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/swan/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/tabard/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/three-tuns/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/two-chairmen/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/yacht/menu",
  "https://www.greeneking.co.uk/pubs/greater-london/ye-olde-cock-tavern/menu",
  "https://www.greeneking.co.uk/pubs/surrey/druids-head/menu",
]);

/** The raw ledger retains these dated readings. Other visits remain eligible. */
export function isExcludedOperatorReading(row: UkPriceBundleRow): boolean {
  if (row.category === "alcohol-free" && contradictsLowNo(row.drinkLabel ?? "")) return true;
  if (GREENE_KING_REREAD_MENUS.has(row.sourceUrl ?? "") &&
      row.observedAt?.startsWith(GREENE_KING_SUPERSEDED_READ_DAY)) return true;

  // Fordwich Arms explicitly labels the menus containing these pre-drinks as samples.
  if (row.venueId !== "venue-uk-w188821488" || row.sourceUrl !== "https://fordwicharms.co.uk/" ||
      row.observedAt !== "2026-12-19T15:49:00.163Z" || row.priceGbp !== 15 || row.servingSize !== "Not stated") return false;
  if (row.category === "other") return row.drinkLabel === "2021 Fordwich Arms Reserve";
  return row.category === "cocktail" && (row.drinkLabel === "Whiskey Apple" || row.drinkLabel === "Lemon Drop");
}
