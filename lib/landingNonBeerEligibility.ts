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
