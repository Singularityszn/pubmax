import { beerPintServing } from "@/lib/beerPintServing";
import { drinkSubtypeFromText } from "@/lib/drinkSubtypes";
import type { Drink } from "@/lib/drinks";
import { MAP_DRINK_CHIPS, type MapDrinkChipId } from "@/lib/mapDrinkChips";

// The pub's own menu prices for the map's five drinks, read from the listed
// rows the Menu tab already shows. A drink with no listed row has no line:
// nothing here is averaged, estimated or carried over from another pub.

export type VenueListedDrinkRow = {
  id: MapDrinkChipId;
  label: string;
  /** The serving the figure buys. */
  unit: "Pint" | "175ml glass";
  priceGbp: number;
  source: string;
  observedAt: string | null;
};

const PINT = /^pint$/i;
const WINE_GLASS = /^175\s*ml\b/i;
const ALES = new Set(["beer-ale", "beer-bitter", "beer-pale-ale", "beer-ipa"]);

function chipOf(drink: Drink): MapDrinkChipId | null {
  const serving = drink.servingSize?.trim() ?? "";
  if (drink.category === "wine") return WINE_GLASS.test(serving) ? "wine" : null;
  // A harvested menu files cider under "other".
  if (drink.category === "beer" ? !beerPintServing(drink.category, drink.servingSize, drink.name)
    : drink.category !== "other" || !PINT.test(serving)) return null;
  const subtype = drinkSubtypeFromText(drink.name)?.id;
  if (subtype === "beer-cider") return "cider";
  if (drink.category !== "beer") return null;
  if (/\bguinness\b/i.test(drink.name)) return "guinness";
  if (subtype === "beer-lager") return "lager";
  return subtype && ALES.has(subtype) ? "ale" : null;
}

/**
 * The cheapest listed price for each map drink at one pub, in chip order.
 * `skip` names the drinks another part of the sheet already prices.
 */
export function venueListedDrinkRows(
  menu: readonly Drink[],
  skip: readonly MapDrinkChipId[] = [],
): VenueListedDrinkRow[] {
  const listed = menu.filter((drink) => drink.provenance.lane === "drink-price-update" && Number.isFinite(drink.priceGbp) && drink.priceGbp > 0);
  return MAP_DRINK_CHIPS.flatMap(({ id, label }) => {
    if (skip.includes(id)) return [];
    const cheapest = listed
      .filter((drink) => chipOf(drink) === id)
      .reduce<Drink | null>((best, drink) => (best && best.priceGbp <= drink.priceGbp ? best : drink), null);
    if (!cheapest) return [];
    return [{
      id,
      label,
      unit: id === "wine" ? "175ml glass" as const : "Pint" as const,
      priceGbp: cheapest.priceGbp,
      source: cheapest.provenance.source,
      observedAt: cheapest.provenance.observedAt,
    }];
  });
}
