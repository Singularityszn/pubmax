import { cheapestDrinkOfNewestReading } from "@/lib/priceObservationDate";
import { isNonAlcoholicDrink } from "@/lib/nonAlcoholicDrinks";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { LONDON_BOROUGH_TILES, type PourLaneId } from "@/lib/landingPourData";

export type NonBeerLane = Exclude<PourLaneId, "beer">;

const nonAlcoholicCocktail = /\b(?:mocktail|virgin|no[ -]alcohol|non[ -]alcoholic|alcohol[ -]free|zero[ -]proof|0[.,]0\s*%?|clean r)\b/i;
const boroughs = new Map(LONDON_BOROUGH_TILES.map(({ name }) => [name.toLowerCase(), name]));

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
  lane: NonBeerLane;
  drink: string;
  servingSize?: string;
  isNonAlcoholicDrink: boolean;
  priceGbp: unknown;
  borough: string;
}): { drink: string; pricePence: number; borough: string } | null {
  const drink = cleanDrink(input.drink);
  const pricePence = exactPence(input.priceGbp);
  const borough = boroughs.get(input.borough.trim().toLowerCase());
  if (!drink || pricePence === null || !borough) return null;
  if (input.lane === "cocktail" && (input.isNonAlcoholicDrink || nonAlcoholicCocktail.test(drink))) return null;
  if (input.lane === "coffee" && !/\bflat\s+white\b/i.test(drink)) return null;
  if (input.lane === "wine" && !/\b(?:125|175|250)\s*ml\b/i.test(input.servingSize ?? "")) return null;
  if (input.lane === "af" && /\b(?:bottle|btl|750\s*ml)\b/i.test(input.servingSize ?? "")) return null;
  return { drink, pricePence, borough };
}

export type ListedPourObservation = {
  pricePence: number;
  drink: string;
  servingSize: string | null;
  sourceUrl: string;
  observedAt: string;
};
export type NonBeerListedIndex = Record<NonBeerLane, Record<string, ListedPourObservation>>;

/** A budget buys the cheapest named serving of a pub's latest eligible menu reading. */
export function selectListedPourObservations(
  rows: readonly UkPriceBundleRow[],
  venues: ReadonlyMap<string, { borough?: string }>,
  recent: (observedAt: string) => boolean,
): NonBeerListedIndex {
  const candidates = new Map<string, { lane: NonBeerLane; venueId: string; priceColumn?: number; observation: ListedPourObservation }[]>();
  for (const row of rows) {
    const lane = nonBeerPourLane(row.category);
    const venue = venues.get(row.venueId);
    if (row.menuOnly || !lane || !venue || row.standing !== "listed" || !row.sourceUrl || !recent(row.observedAt)) continue;
    const eligible = eligibleLandingNonBeerRow({
      lane, drink: row.drinkLabel ?? "", servingSize: row.servingSize,
      isNonAlcoholicDrink: isNonAlcoholicDrink(row.drinkLabel ?? ""),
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
  const selected: NonBeerListedIndex = { wine: {}, cocktail: {}, af: {}, coffee: {} };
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

export function nonBeerPourLane(category: string | null): NonBeerLane | null {
  if (category === "alcohol-free") return "af";
  return category === "wine" || category === "cocktail" || category === "coffee" ? category : null;
}

export function listedPourDrinkLabel(row: Pick<ListedPourObservation, "drink" | "servingSize">): string {
  return row.servingSize && row.servingSize !== "Not stated" && !row.drink.toLowerCase().includes(row.servingSize.toLowerCase())
    ? `${row.drink}, ${row.servingSize}` : row.drink;
}
