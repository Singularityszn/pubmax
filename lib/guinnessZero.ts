// Guinness 0.0 at UK pubs, for /drink/guinness-0-0.
//
// Most menus sell it as a can and few say how much is poured. Every price keeps
// the serving its menu states, prices are compared only inside one serving, and
// an assumed pint is never one.

import type { Route } from "next";

import type { PricedLandingRow } from "@/lib/pricedLanding";
import { median } from "@/lib/zones";

export const GUINNESS_ZERO_SLUG = "guinness-0-0";
export const GUINNESS_ZERO_ROUTE = `/drink/${GUINNESS_ZERO_SLUG}` as Route;
export const SIZE_NOT_STATED = "Size not stated";

/** Pubs before a serving gets a line of its own, and before a town does. */
const SERVING_FLOOR = 5;
const TOWN_FLOOR = 5;
/** Pubs before the page exists at all. */
const PAGE_FLOOR = 20;
const LIST_LIMIT = 10;
const TOWN_LIST_LIMIT = 5;

/** Words a menu may print around the name. Any other word means another drink shares the line. */
const NAME_WORDS = new Set(
  ("guinness guiness diageo diagio st james gate dublin ireland draught draft stout beer micro microdraught can cans bottle bottled pint " +
    "zero free alcohol non alc alcoholic abv ml").split(" "),
);
const NAMES_GUINNESS = /\bguin+ess\b/i;
const NAMES_ZERO = /(?<![\d.,])0(?:[.,'’]?0+)?(?![\d.,]*[1-9])|\bzero\b|\balcohol[\s-]*free\b|\bnon[\s-]*alc/i;

/** The menu line is Guinness 0.0 and nothing else. A printed strength above zero rules it out. */
export function isGuinnessZero(label: string | null | undefined): boolean {
  if (!label || !NAMES_GUINNESS.test(label) || !NAMES_ZERO.test(label)) return false;
  if ([...label.matchAll(/(\d+(?:[.,]\d+)?)\s*%/g)].some(([, strength]) => /[1-9]/.test(strength!))) return false;
  return (label.toLowerCase().match(/[a-z]+/g) ?? []).every((word) => NAME_WORDS.has(word));
}

const HALF_PINT = new Set(["half", "half a", "a half", "½", "½ a", "1/2", "1/2 a"]);
const ONE_PINT = new Set(["", "1", "1.0", "one", "a", "full", "a full", "1 full", "one full"]);

export type GuinnessZeroServing = { label: string; kind: "can" | "bottle" | "pint" | "half" | "other" };

/** What the menu says the price buys. Null when it names a pint and a can or bottle at once. */
export function guinnessZeroServing(row: { drinkLabel?: string; servingSize?: string; assumedPint?: true }): GuinnessZeroServing | null {
  const stated = row.assumedPint || /assumed|not stated/i.test(row.servingSize ?? "") ? "" : row.servingSize ?? "";
  const text = `${stated} ${row.drinkLabel ?? ""}`.toLowerCase();
  const can = /\bcans?\b/.test(text);
  const bottle = /\bbottle[sd]?\b/.test(text);
  // MicroDraught is poured from a can.
  const packaged = can || bottle || /\bmicro/.test(text);
  const [, amount, unit] = /(\d{2,3})\s*(ml|cl)\b/.exec(text) ?? [];
  const size = amount ? `${unit === "cl" ? Number(amount) * 10 : amount} ml` : null;
  if (/\bpints?\b/.test(text)) {
    if (packaged) return null;
    // One pint is only what the menu writes as one pint, so the words beside "pint" come from a closed list.
    // The drink's name holds one zero. Any other zero, or one before "pints", is a quantity.
    const name = (row.drinkLabel ?? "").toLowerCase().replace(/(?:(?<![\d.,])0(?:[.,'’]?0+)?\s*%?(?![.,]?\d|\/)|\bzero\b)(?!\s*pints)/, " ");
    const words = `${stated.toLowerCase()} ${name}`.replace(/568\s*ml|\bpints?\b/g, " ").match(/[^\s()[\],;:'’"–-]+/g) ?? [];
    const amount = words.filter((word) => word === "zero" || !NAME_WORDS.has(word)).join(" ");
    if (HALF_PINT.has(amount)) return { label: "Half pint", kind: "half" };
    return ONE_PINT.has(amount) ? { label: "Pint", kind: "pint" } : { label: "Not one pint", kind: "other" };
  }
  if (can && bottle) return { label: "Can or bottle", kind: "other" };
  if (size === "568 ml" && !packaged) return { label: "Pint", kind: "pint" };
  if (can) return { label: size ? `${size} can` : "Can", kind: "can" };
  if (bottle) return { label: size ? `${size} bottle` : "Bottle", kind: "bottle" };
  return { label: size ?? SIZE_NOT_STATED, kind: "other" };
}

export type GuinnessZeroPrice = GuinnessZeroServing & { pence: number; observedOn: string };
export type GuinnessZeroPub = {
  id: string;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  /** The place its address names, where no town page holds it. */
  locality: string | null;
  /** Index into the towns, or null where no town holds the pub. */
  town: number | null;
  prices: GuinnessZeroPrice[];
};

/** One price for each serving: its newest reading, and the cheapest line of that reading. */
export function pricesByServing(prices: readonly GuinnessZeroPrice[]): GuinnessZeroPrice[] {
  const held = new Map<string, GuinnessZeroPrice>();
  for (const price of prices) {
    const known = held.get(price.label);
    if (!known || price.observedOn > known.observedOn || (price.observedOn === known.observedOn && price.pence < known.pence)) {
      held.set(price.label, price);
    }
  }
  // An unstated line stays when it is newer or cheaper than every stated one, so "from" is the pub's lowest price.
  const unstated = held.get(SIZE_NOT_STATED);
  if (unstated && [...held.values()].some((price) => price !== unstated && price.observedOn >= unstated.observedOn && price.pence <= unstated.pence)) {
    held.delete(SIZE_NOT_STATED);
  }
  return [...held.values()];
}

type Priced = { pub: GuinnessZeroPub; price: GuinnessZeroPrice };
type GuinnessZeroServingSummary = {
  label: string;
  pubs: number;
  lowPence: number;
  highPence: number;
  /** Only for one stated size. Cans and bottles of unknown size have no common middle. */
  medianPence: number | null;
};
type RankedServing = { total: number; tiedLowest: number; lowestPlace: string | null; rows: PricedLandingRow[] };
export type GuinnessZeroLanding = {
  totalPubs: number;
  servings: GuinnessZeroServingSummary[];
  cans: RankedServing;
  pints: RankedServing;
  towns: { name: string; total: number; pubs: { id: string; name: string; street: string | null; price: GuinnessZeroPrice }[] }[];
  newestOn: string;
};

const byPrice = (a: Priced, b: Priced) =>
  a.price.pence - b.price.pence || a.pub.name.localeCompare(b.pub.name, "en-GB") || a.pub.id.localeCompare(b.pub.id);

const nameKey = (name: string) => name.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]/g, "");

/** The street an address opens with, without its number. */
function streetOf(address: string | null): string | null {
  const part = address?.split(",").find((text) => /[a-z]{3}/i.test(text));
  return part?.trim().replace(/^\d[\d\s–-]*[a-z]?\s+/i, "") || null;
}

function ranked(priced: readonly Priced[], kind: GuinnessZeroServing["kind"], towns: readonly string[]): RankedServing {
  const cheapest = new Map<string, Priced>();
  for (const entry of priced.filter(({ price }) => price.kind === kind).sort(byPrice)) {
    if (!cheapest.has(entry.pub.id)) cheapest.set(entry.pub.id, entry);
  }
  const all = [...cheapest.values()];
  const placeOf = (pub: GuinnessZeroPub) => (pub.town === null ? pub.locality : towns[pub.town]) ?? "";
  return {
    total: all.length,
    tiedLowest: all.filter(({ price }) => price.pence === all[0]!.price.pence).length,
    lowestPlace: all[0] ? placeOf(all[0].pub) || null : null,
    rows: all.slice(0, LIST_LIMIT).map(({ pub, price }, index) => {
      const town = placeOf(pub);
      return {
        rank: index + 1,
        venueId: pub.id,
        venueName: pub.name,
        ...(pub.address ? { branchAddress: pub.address } : {}),
        borough: pub.address?.toLowerCase().includes(town.toLowerCase()) ? "" : town,
        pintName: price.label,
        priceGbp: price.pence / 100,
        publisher: null,
        observedAt: price.observedOn,
        latitude: pub.lat,
        longitude: pub.lng,
      };
    }),
  };
}

export function buildGuinnessZeroLanding(pubs: readonly GuinnessZeroPub[], towns: readonly string[]): GuinnessZeroLanding | null {
  if (pubs.length < PAGE_FLOOR) return null;
  const priced = pubs.flatMap((pub) => pub.prices.map((price) => ({ pub, price })));

  const servings = [...Map.groupBy(priced, ({ price }) => price.label)]
    .filter(([, entries]) => entries.length >= SERVING_FLOOR)
    .map(([label, entries]) => {
      const pence = entries.map(({ price }) => price.pence);
      const middle = label === "Pint" || /^\d/.test(label) ? median(pence) : null;
      return { label, pubs: entries.length, lowPence: Math.min(...pence), highPence: Math.max(...pence), medianPence: middle === null ? null : Math.round(middle) };
    })
    .sort((a, b) => Number(a.label === SIZE_NOT_STATED) - Number(b.label === SIZE_NOT_STATED) || b.pubs - a.pubs);

  const townRows = [...Map.groupBy(pubs.filter(({ town }) => town !== null), ({ town }) => town!)].flatMap(([index, members]) => {
    if (members.length < TOWN_FLOOR) return [];
    const cheapest = members.map((pub) => pub.prices.map((price) => ({ pub, price })).sort(byPrice)[0]!).sort(byPrice);
    const shown = cheapest.slice(0, TOWN_LIST_LIMIT);
    const named = Map.groupBy(shown, ({ pub }) => nameKey(pub.name));
    return [{
      name: towns[index]!,
      total: members.length,
      pubs: shown.map(({ pub, price }) => ({
        id: pub.id,
        name: pub.name,
        street: named.get(nameKey(pub.name))!.length > 1 ? streetOf(pub.address) ?? pub.locality : null,
        price,
      })),
    }];
  });

  return {
    totalPubs: pubs.length,
    servings,
    cans: ranked(priced, "can", towns),
    pints: ranked(priced, "pint", towns),
    towns: townRows.sort((a, b) => a.name.localeCompare(b.name, "en-GB")),
    newestOn: priced.map(({ price }) => price.observedOn).sort().at(-1)!,
  };
}
