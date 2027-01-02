import { cheapestDrinkOfNewestReading } from "@/lib/priceObservationDate";
import { isNonAlcoholicDrink } from "@/lib/nonAlcoholicDrinks";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { ListedPourObservation } from "@/lib/listedPourObservation";
import { LONDON_BOROUGHS } from "@/lib/landingPourData";
import { LISTED_POUR_LANES, pourLanesServedBy, type ListedPourLane } from "@/lib/pourServing";

const nonAlcoholicCocktail = /\b(?:mocktail|virgin|no[ -]alcohol|non[ -]alcoholic|alcohol[ -]free|zero[ -]proof|0[.,]0\s*%?|clean r|trace alcohol)\b/i;
const boroughs = new Map(LONDON_BOROUGHS.map((name) => [name.toLowerCase(), name]));

function cleanDrink(value: string): string | null {
  const drink = value.trim();
  if (
    !drink || drink.length > 56 || !/^[A-Z0-9]/.test(drink) ||
    /\b(?:kcal|kcals|calories)\b/i.test(drink) || /\d\s*kcal/i.test(drink) ||
    /^(?:and|with|or|a|the)\s/i.test(drink) || /\(Our\b/i.test(drink)
  ) return null;
  return drink === drink.toUpperCase() ? drink.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase()) : drink;
}

function exactPence(price: unknown): number | null {
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) return null;
  const pence = Math.round(price * 100);
  return Math.abs(price * 100 - pence) < 0.000001 ? pence : null;
}

export function eligibleLandingNonBeerRow(input: {
  lane: ListedPourLane;
  drink: string;
  isNonAlcoholicDrink: boolean;
  priceGbp: unknown;
  borough: string;
}): { drink: string; pricePence: number; borough: string } | null {
  const drink = cleanDrink(input.drink);
  const pricePence = exactPence(input.priceGbp);
  const borough = boroughs.get(input.borough.trim().toLowerCase());
  if (!drink || pricePence === null || !borough) return null;
  if (input.lane === "cocktail" && (input.isNonAlcoholicDrink || nonAlcoholicCocktail.test(drink))) return null;
  return { drink, pricePence, borough };
}

export type NonBeerListedIndex = Record<ListedPourLane, Record<string, ListedPourObservation>>;

/** A budget buys the cheapest named serving of a pub's latest eligible menu reading. */
export function selectListedPourObservations(
  rows: readonly UkPriceBundleRow[],
  venues: ReadonlyMap<string, { borough?: string }>,
  recent: (observedAt: string) => boolean,
): NonBeerListedIndex {
  const candidates = new Map<string, { lane: ListedPourLane; venueId: string; priceColumn?: number; observation: ListedPourObservation }[]>();
  for (const row of rows) {
    const venue = venues.get(row.venueId);
    if (row.menuOnly || !venue || row.standing !== "listed" || !row.sourceUrl || !recent(row.observedAt)) continue;
    const drinkLabel = row.drinkLabel ?? "";
    for (const lane of pourLanesServedBy({ ...row, drink: drinkLabel })) {
      const eligible = eligibleLandingNonBeerRow({
        lane, drink: drinkLabel, isNonAlcoholicDrink: isNonAlcoholicDrink(drinkLabel),
        priceGbp: row.priceGbp, borough: venue.borough ?? row.londonBorough ?? "",
      });
      if (!eligible) continue;
      const key = `${lane}\0${row.venueId}`;
      const list = candidates.get(key) ?? [];
      list.push({ lane, venueId: row.venueId, priceColumn: row.priceColumn, observation: {
        pricePence: eligible.pricePence, drink: eligible.drink,
        servingSize: row.servingSize && row.servingSize !== "unknown" ? row.servingSize : null,
        sourceUrl: row.sourceUrl, observedAt: row.observedAt,
      } });
      candidates.set(key, list);
    }
  }
  const selected = Object.fromEntries(LISTED_POUR_LANES.map((lane) => [lane, {}])) as NonBeerListedIndex;
  for (const list of candidates.values()) {
    const best = cheapestDrinkOfNewestReading(
      list,
      // A menu's price columns are separate offerings, as the bundle reader keys them.
      ({ observation, priceColumn }) => `${observation.drink.toLowerCase()}\0${observation.servingSize ?? ""}\0${priceColumn ?? ""}`,
      ({ observation }) => ({ observedAt: observation.observedAt, priceGbp: observation.pricePence / 100 }),
    );
    if (best) selected[best.lane][best.venueId] = best.observation;
  }
  return selected;
}
