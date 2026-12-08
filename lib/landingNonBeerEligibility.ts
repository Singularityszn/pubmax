import type { PourLaneId } from "@/lib/landingPourData";

type NonBeerLane = Exclude<PourLaneId, "beer">;

const nonAlcoholicCocktail = /\b(?:mocktail|virgin|no[ -]alcohol|non[ -]alcoholic|alcohol[ -]free|zero[ -]proof|0[.,]0\s*%?)\b/i;

export function isEligibleLandingNonBeerRow(
  lane: NonBeerLane,
  drink: string,
  servingSize: string | undefined,
  isNonAlcoholicDrink: boolean,
): boolean {
  if (lane === "cocktail" && (isNonAlcoholicDrink || nonAlcoholicCocktail.test(drink))) return false;
  if (lane === "coffee" && !/\bflat\s+white\b/i.test(drink)) return false;
  if (lane === "wine" && !/\b(?:125|175|250)\s*ml\b/i.test(servingSize ?? "")) return false;
  if (lane === "af" && /\b(?:bottle|btl|750\s*ml)\b/i.test(servingSize ?? "")) return false;
  return true;
}
