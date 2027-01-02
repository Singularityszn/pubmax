import { isCiderLabel } from "@/lib/beerPintServing";
import type { PourLaneId } from "@/lib/landingPourData";
import { isComparablePintServing } from "@/lib/comparablePint.mjs";
import { maybeAlcoholFree } from "@/lib/nonAlcoholicDrinks";

/** The drinks whose prices come from the pubs' listed menu rows. */
export type ListedPourLane = Exclude<PourLaneId, "beer" | "guinness">;

export type MenuServing = { category: string; drink: string; servingSize?: string; priceColumn?: number };

const PINT = /^(?:(?:1\s*)?pint|568\s*ml)$/i;
// A bare 200 ml or 20 cl row is a mini bottle on these menus.
const PROSECCO_GLASS = /^(?:(?:small\s+|large\s+)?glass|1\d\d\s*ml(?:\s+glass)?|200\s*ml\s+glass|glass\s*\(?(?:1\d\d|200)\s*ml\)?)$/i;
const SINGLE = /^(?:single(?:\s*\(?25\s*ml\)?)?|25\s*ml(?:\s+single)?)$/i;
// A "Cup" of juice or milk on these menus is a child's portion.
const ONE_SOFT_DRINK = /^(?:glass|can|bottle|glass bottle|bottle\/can|pint(?: glass)?|half(?: pint)?|single drink|regular|reg|small|medium|large)$/i;
const MIXED_GIN = /\b(?:mixers?|tonic|lemonade|soda|slim(?:line)?|double|dbl|g\s*&\s*t|sloe|liqueur|martini|fizz|cocktail)\b/i;
// Britvic bottles are 125 ml to 200 ml mixers, and the menus do not print their size.
const NOT_ONE_SOFT_DRINK = /\b(?:britvic|jugs?|pitchers?|carafe|sharing|mixers?|tonic|ginger ale|bitter lemon|soda water|(?:club )?soda|cordial|dash|splash|shots?|syrup|add|extra)\b/i;
const STATED_VOLUME = /(\d+(?:\.\d+)?)\s*(ml|cl|l|lit(?:re|er)s?|oz)\b/gi;
const ML_PER_UNIT: Readonly<Record<string, number>> = { ml: 1, cl: 10, oz: 28.4 };
// 200 ml packs are mixers and children's cartons.
const SOFT_DRINK_ML = { min: 250, max: 600 };

function statedMl(text: string): number[] {
  return [...text.matchAll(STATED_VOLUME)].map(([, amount, unit]) => Number(amount) * (ML_PER_UNIT[unit!.toLowerCase()] ?? 1000));
}

function oneSoftDrink(drink: string, serving: string): boolean {
  if (NOT_ONE_SOFT_DRINK.test(drink) || NOT_ONE_SOFT_DRINK.test(serving)) return false;
  const volumes = statedMl(`${drink} ${serving}`);
  if (volumes.some((ml) => ml < SOFT_DRINK_ML.min || ml > SOFT_DRINK_ML.max)) return false;
  return ONE_SOFT_DRINK.test(serving) || statedMl(serving).length > 0;
}

// A deal or an upgrade is not the price of one pint.
const NOT_ONE_PINT = /\b(?:add|upgrade|\d+\s*(?:x|for)|x\s*\d+)\b/i;

const SERVES: Record<ListedPourLane, (row: MenuServing & { servingSize: string }) => boolean> = {
  cider: ({ category, drink, servingSize, priceColumn }) => (category === "beer" || category === "other") &&
    priceColumn === undefined && PINT.test(servingSize) && isCiderLabel(drink) && isComparablePintServing({ cheapestPint: drink }) && !NOT_ONE_PINT.test(drink),
  wine: ({ category, servingSize }) => category === "wine" && /\b(?:125|175|250)\s*ml\b/i.test(servingSize),
  prosecco: ({ category, drink, servingSize }) => category === "wine" && /\bprosecco\b/i.test(drink) &&
    !/\b(?:bottles?|btl|magnum)\b/i.test(drink) && PROSECCO_GLASS.test(servingSize),
  cocktail: ({ category }) => category === "cocktail",
  gin: ({ category, drink, servingSize }) => category === "gin" && SINGLE.test(servingSize) && !MIXED_GIN.test(drink),
  af: ({ category, servingSize }) => category === "alcohol-free" && !/\b(?:bottle|btl|750\s*ml)\b/i.test(servingSize),
  soft: ({ category, drink, servingSize }) => category === "soft-drink" && oneSoftDrink(drink, servingSize),
  coffee: ({ category, drink }) => category === "coffee" && /\bflat\s+white\b/i.test(drink),
};

const ALSO_ALCOHOL_FREE: readonly ListedPourLane[] = ["af", "soft", "coffee"];

export const LISTED_POUR_LANES = Object.keys(SERVES) as ListedPourLane[];

/** Every drink this menu row prices. One prosecco row can be both a wine and a prosecco. */
export function pourLanesServedBy(row: MenuServing): ListedPourLane[] {
  const named = { ...row, servingSize: (row.servingSize ?? "").trim() };
  const alcoholFree = maybeAlcoholFree(row.drink);
  return LISTED_POUR_LANES.filter((lane) => (!alcoholFree || ALSO_ALCOHOL_FREE.includes(lane)) && SERVES[lane](named));
}
