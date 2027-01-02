import { BEERS } from "@/lib/beers";
import { mapDrinkPickOption, type MapDrinkPick } from "@/lib/drinkLanes";
import { formatMoneyPence, currencyForVenueId } from "@/lib/formatGbp";
import { haversineKm } from "@/lib/haversine";
import { localBeerBounds, localBeerCell } from "@/lib/localBeerCell";
import { inPubMapBounds } from "@/lib/pubMapBounds.mjs";
import { walkMinutesFromKm } from "@/lib/walkMinutes";

// The closest pubs that list one drink, for anywhere in the UK and Ireland.
//
// The browser asks for one drink in one map area (lib/localBeerCell.ts) and ranks the pubs
// itself, so the exact spot never leaves the phone and a CDN can keep each answer.

type BeerListId = `beer-${string}`;
export type NearDrinkId =
  | "pint" | "guinness" | "wine" | "coke" | "coffee" | "alcohol-free"
  | "cocktail" | "whisky" | "gin" | "rum" | "vodka" | "shot" | "soft-drink" | "tea"
  | BeerListId;

export type NearDrink = { id: NearDrinkId; label: string; noun: string };

/** The choices that always stand on the row. */
export const NEAR_DRINK_CHOICES: readonly NearDrink[] = [
  { id: "pint", label: "Pint", noun: "pint" },
  { id: "guinness", label: "Guinness", noun: "Guinness" },
  { id: "wine", label: "Wine", noun: "wine" },
  { id: "coke", label: "Coke", noun: "Coke" },
  { id: "coffee", label: "Coffee", noun: "coffee" },
  { id: "alcohol-free", label: "Alcohol-free", noun: "alcohol-free drink" },
];

export function nearDrinkForBeer(beerId: string): NearDrinkId {
  return beerId === "guinness" ? "guinness" : `beer-${beerId}`;
}

/** The list for a drink picked on the map. */
export function nearDrinkForMapPick(pick: MapDrinkPick): NearDrinkId | null {
  if (pick === "beer") return "pint";
  return pick === "other" ? null : pick;
}

const PICKS = ["cocktail", "whisky", "gin", "rum", "vodka", "shot", "soft-drink", "tea"] as const satisfies readonly (MapDrinkPick & NearDrinkId)[];

/** Every list. The ones past the first six show only once a visitor chose that drink. */
export const NEAR_DRINKS: readonly NearDrink[] = [
  ...NEAR_DRINK_CHOICES,
  ...PICKS.map((pick) => ({ id: pick, label: mapDrinkPickOption(pick).label, noun: mapDrinkPickOption(pick).noun })),
  ...BEERS.filter(({ id }) => id !== "guinness").map(({ id, label }) => ({ id: nearDrinkForBeer(id), label, noun: label })),
];

export function nearDrink(id: string | null | undefined): NearDrink | null {
  return NEAR_DRINKS.find((drink) => drink.id === id) ?? null;
}

/** One listed price: pence or cent, the drink's own name, its stated size or null, and the day it was read. */
export type NearDrinkPrice = readonly [amount: number, name: string, size: string | null, day: string];
export type NearDrinkPubRow = readonly [id: string, name: string, lat: number, lng: number, prices: readonly NearDrinkPrice[]];
/** One map area's answer. `cells` names every area that lists this drink, so the browser knows where to look next. */
export type NearDrinkArea = { cells: readonly string[]; pubs: readonly NearDrinkPubRow[] };

export type NearDrinkPub = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  km: number;
  minutes: number;
  prices: readonly NearDrinkPrice[];
};

type Point = { lat: number; lng: number };

/** Shown when no pub in the walk lists the drink. */
const FURTHER_OUT = 3;

export function nearDrinkUrl(drink: NearDrinkId, cell: string): string {
  return `/api/near-drinks/${drink}/${cell}`;
}

/** The shortest distance from the spot to an area's edge, held just under so rounding never skips an area. */
function kmToCell(point: Point, cell: string): number {
  const bounds = localBeerBounds(cell);
  if (!bounds) return Infinity;
  const lat = Math.min(Math.max(point.lat, bounds.south), bounds.north);
  const lng = Math.min(Math.max(point.lng, bounds.west), bounds.east);
  return haversineKm([point.lng, point.lat], [lng, lat]) * 0.99;
}

/** False for a spot outside the area we map. */
export function isNearDrinkPlace(point: Point): boolean {
  return inPubMapBounds(point.lat, point.lng) && localBeerBounds(localBeerCell(point)) !== null;
}

/** How many areas apart two areas are, so the eight around an area are ring 1. */
function ringOf(home: string, cell: string): number {
  const [[row, column], [toRow, toColumn]] = [home, cell].map((id) => id.split("_").map(Number)) as [number[], number[]];
  return Math.max(Math.abs(row! - toRow!), Math.abs(column! - toColumn!));
}

/**
 * Every pub within the walk that lists the drink, or the closest few when the walk holds none.
 * It reads areas outward, a ring at a time, and stops once no unread area can hold a closer pub.
 * An area that did not answer hides only what lies beyond it: when it could hold the closest pub,
 * the whole answer fails.
 */
export async function findNearDrinks(
  point: Point,
  minutes: number,
  read: (cell: string) => Promise<NearDrinkArea>,
): Promise<NearDrinkPub[]> {
  const home = localBeerCell(point);
  const own = await read(home);
  const pubs: NearDrinkPub[] = [];
  const add = (area: NearDrinkArea) => {
    for (const [id, name, lat, lng, prices] of area.pubs) {
      const km = haversineKm([point.lng, point.lat], [lng, lat]);
      pubs.push({ id, name, lat, lng, km, minutes: walkMinutesFromKm(km), prices });
    }
    pubs.sort((a, b) => a.km - b.km || a.id.localeCompare(b.id));
  };
  add(own);
  let unread = own.cells
    .filter((cell) => cell !== home)
    .map((cell) => ({ cell, km: kmToCell(point, cell), ring: ringOf(home, cell) }))
    .sort((a, b) => a.km - b.km);
  let missed: { km: number; error: unknown } | undefined;
  while (unread[0]) {
    const inWalk = pubs.some((pub) => pub.minutes <= minutes);
    const reach = inWalk ? 0 : pubs[FURTHER_OUT - 1]?.km ?? Infinity;
    const needed = unread.filter(({ km }) => km < reach || walkMinutesFromKm(km) <= minutes);
    if (!needed[0] || (missed && missed.km <= needed[0].km)) break;
    const walkable = needed.filter(({ km }) => walkMinutesFromKm(km) <= minutes);
    const batch = walkable.length > 0 ? walkable : needed.filter(({ ring }) => ring <= needed[0]!.ring);
    const answers = await Promise.allSettled(batch.map(({ cell }) => read(cell)));
    for (const [index, answer] of answers.entries()) {
      if (answer.status === "fulfilled") add(answer.value);
      else if (!missed || batch[index]!.km < missed.km) missed = { km: batch[index]!.km, error: answer.reason };
    }
    unread = unread.filter((area) => !batch.includes(area));
  }
  const walkGap = missed !== undefined && walkMinutesFromKm(missed.km) <= minutes;
  const inWalk = pubs.filter((pub) => pub.minutes <= minutes);
  if (inWalk.length > 0 && !walkGap) return inWalk;
  const closest = pubs.filter(({ km }) => !missed || km <= missed.km).slice(0, FURTHER_OUT);
  if (missed && (walkGap || closest.length === 0)) throw missed.error;
  return closest;
}

/** The size most menus print for each drink, first. Any other stated size follows, then a row with none. */
const USUAL_SIZES: Partial<Record<NearDrinkId, readonly string[]>> = {
  wine: ["175 ml", "125 ml", "250 ml", "150 ml"],
  whisky: ["25 ml", "Single", "35 ml", "35.5 ml"],
  gin: ["25 ml", "Single", "35 ml", "35.5 ml"],
  rum: ["25 ml", "Single", "35 ml", "35.5 ml"],
  vodka: ["25 ml", "Single", "35 ml", "35.5 ml"],
  coke: ["Half", "330 ml", "330 ml bottle", "Pint"],
  "soft-drink": ["Half", "330 ml", "330 ml bottle", "Pint"],
};
const BEER_SIZES = ["Pint", "Half"] as const;

/** Only a measured size can be compared. A "bottle" or a "large" can hold any amount. */
export function isMeasuredSize(size: string | null): size is string {
  return size !== null && /^(?:Pint|Half|Third|Two thirds|\d+(?:\.\d+)? ml(?: \w+)?)$/.test(size);
}

/** The one price a pub's row prints in the closest list. */
export function usualPrice(drink: NearDrinkId, prices: readonly NearDrinkPrice[]): NearDrinkPrice {
  const usual: readonly string[] = USUAL_SIZES[drink] ?? BEER_SIZES;
  const rank = ([, , size]: NearDrinkPrice) => {
    const at = size === null ? -1 : usual.indexOf(size);
    return at >= 0 ? at : isMeasuredSize(size) ? usual.length : usual.length + 1;
  };
  return [...prices].sort((a, b) => rank(a) - rank(b) || a[0] - b[0] || a[1].localeCompare(b[1]))[0]!;
}

export type NearDrinkRow = { pub: NearDrinkPub; price: NearDrinkPrice };
export type NearDrinkGroup = { size: string | null; rows: NearDrinkRow[] };

/**
 * Cheapest first, one group for each size, because a half is never cheaper than a pint of the same.
 * Sizes that hold no stated amount come last, closest first: their prices cannot be ranked.
 * Pounds and euros never share a group.
 */
export function cheapestNearDrinks(pubs: readonly NearDrinkPub[]): NearDrinkGroup[] {
  const groups = new Map<string, NearDrinkGroup>();
  const unranked: NearDrinkRow[] = [];
  for (const pub of pubs) {
    for (const price of pub.prices) {
      const size = price[2];
      if (!isMeasuredSize(size)) {
        unranked.push({ pub, price });
        continue;
      }
      const key = `${currencyForVenueId(pub.id)} ${size}`;
      const group = groups.get(key) ?? { size, rows: [] };
      group.rows.push({ pub, price });
      groups.set(key, group);
    }
  }
  const ranked = [...groups.values()];
  for (const { rows } of ranked) rows.sort((a, b) => a.price[0] - b.price[0] || a.pub.km - b.pub.km || a.pub.id.localeCompare(b.pub.id));
  ranked.sort((a, b) => b.rows.length - a.rows.length || a.size!.localeCompare(b.size!));
  return unranked.length > 0 ? [...ranked, { size: null, rows: unranked }] : ranked;
}

export function nearDrinkMoney(pubId: string, [amount]: NearDrinkPrice): string {
  return formatMoneyPence(amount, currencyForVenueId(pubId));
}
