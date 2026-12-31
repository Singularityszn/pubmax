// The pint prices at the top of /spoons-value. Pure: scripts/build_spoons_beer_prices.ts
// keeps each pub's own listed pints, and every figure printed is worked out here
// from the ones still recent today.

import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { formatPence } from "@/lib/formatGbp";
import { median } from "@/lib/zones";

/** Beers on tap in nearly every Wetherspoon. A price needs one of these whole menu names. */
export const SPOONS_BEERS = [
  { id: "guinness", label: "Guinness", menuNames: ["guinness"] },
  { id: "carling", label: "Carling", menuNames: ["carling"] },
  { id: "stella-artois", label: "Stella Artois", menuNames: ["stella artois"] },
  { id: "bud-light", label: "Bud Light", menuNames: ["bud light"] },
  { id: "worthingtons", label: "Worthington's", menuNames: ["worthington's", "worthington's creamflow"] },
  { id: "doom-bar", label: "Doom Bar", menuNames: ["doom bar", "sharp's doom bar"] },
  { id: "abbot-ale", label: "Abbot Ale", menuNames: ["abbot ale", "greene king abbot ale"] },
  { id: "punk-ipa", label: "Punk IPA", menuNames: ["punk ipa", "brewdog punk ipa"] },
] as const;
type SpoonsBeerId = (typeof SPOONS_BEERS)[number]["id"];

export const SPOONS_PLACES = ["London", "Rest of England", "Scotland", "Wales", "Northern Ireland"] as const;
export type SpoonsPlace = (typeof SPOONS_PLACES)[number];

/** A middle price of one or two pubs is not a comparison. */
const MIN_PUBS = 3;

export type SpoonsPub = {
  id: string;
  name: string;
  town: string;
  place: SpoonsPlace;
  /** Pence and the London day the price was read. */
  pints: Partial<Record<SpoonsBeerId, readonly [pence: number, readOn: string]>>;
};

type PubRef = Pick<SpoonsPub, "id" | "name" | "town">;
/** One pub at this price, and how many others charge the same. */
type SpoonsPricePoint = { pence: number; pub: PubRef; others: number };

export type SpoonsBeerSummary = {
  pubCount: number;
  readFrom: string;
  readTo: string;
  beers: {
    id: SpoonsBeerId;
    label: string;
    middle: number;
    cheapest: SpoonsPricePoint;
    dearest: SpoonsPricePoint;
    places: Record<SpoonsPlace, number | null>;
  }[];
  /** The London pub where one pint of every beer in the table costs least. */
  cheapestLondon: SpoonsPricePoint | null;
};

export function spoonsBeerFor(label: string): SpoonsBeerId | null {
  const name = label.trim().toLowerCase().replace(/’/g, "'").replace(/\s+/g, " ");
  return SPOONS_BEERS.find(({ menuNames }) => (menuNames as readonly string[]).includes(name))?.id ?? null;
}

function middlePence(pence: readonly number[]): number | null {
  const value = pence.length < MIN_PUBS ? null : median(pence);
  return value === null ? null : Math.round(value);
}

function pricePoint(priced: readonly { pence: number; pub: SpoonsPub }[], pick: (...pence: number[]) => number): SpoonsPricePoint | null {
  if (priced.length === 0) return null;
  const pence = priced.map((row) => row.pence).reduce((a, b) => pick(a, b));
  const pubs = priced.filter((row) => row.pence === pence).map(({ pub }) => pub)
    .sort((a, b) => a.name.localeCompare(b.name, "en-GB") || a.id.localeCompare(b.id));
  const { id, name, town } = pubs[0]!;
  return { pence, pub: { id, name, town }, others: pubs.length - 1 };
}

/** Null when no beer has enough recent prices. */
export function summariseSpoonsBeers(pubs: readonly SpoonsPub[], firstDay: string, today: string): SpoonsBeerSummary | null {
  const used = new Set<string>();
  const days: string[] = [];
  const beers = SPOONS_BEERS.flatMap(({ id, label }) => {
    const priced = pubs.flatMap((pub) => {
      const pint = pub.pints[id];
      return pint && pint[1] >= firstDay && pint[1] <= today ? [{ pence: pint[0], readOn: pint[1], pub }] : [];
    });
    const all = middlePence(priced.map(({ pence }) => pence));
    const cheapest = pricePoint(priced, Math.min);
    const dearest = pricePoint(priced, Math.max);
    if (all === null || !cheapest || !dearest) return [];
    for (const { pub, readOn } of priced) {
      used.add(pub.id);
      days.push(readOn);
    }
    const places = Object.fromEntries(SPOONS_PLACES.map((place) =>
      [place, middlePence(priced.filter(({ pub }) => pub.place === place).map(({ pence }) => pence))],
    )) as Record<SpoonsPlace, number | null>;
    return [{ id, label, middle: all, cheapest, dearest, places, priced }];
  });
  if (beers.length === 0) return null;
  days.sort();
  const rounds = pubs.filter(({ place }) => place === "London").flatMap((pub) => {
    const pence = beers.map(({ priced }) => priced.find((row) => row.pub === pub)?.pence);
    return pence.every((value) => value !== undefined) ? [{ pub, pence: pence.reduce((a, b) => a + b, 0) }] : [];
  });
  return {
    pubCount: used.size,
    readFrom: days[0]!,
    readTo: days.at(-1)!,
    beers: beers.map(({ id, label, middle, cheapest, dearest, places }) => ({ id, label, middle, cheapest, dearest, places })).sort((a, b) => a.middle - b.middle),
    cheapestLondon: pricePoint(rounds, Math.min),
  };
}

/** "28 December 2026", "1 to 28 December 2026" or "30 November 2026 to 28 December 2026". */
export function spoonsReadDates({ readFrom, readTo }: SpoonsBeerSummary): string {
  const [from, to] = [readFrom, readTo].map((day) => formatObservedDate(new Date(`${day}T12:00:00Z`)));
  if (from === to) return to!;
  return readFrom.slice(0, 7) === readTo.slice(0, 7) ? `${Number(readFrom.slice(8))} to ${to}` : `${from} to ${to}`;
}

export const SPOONS_BEER_TITLE = "Wetherspoons beer prices";

function hasPrice({ beers }: SpoonsBeerSummary, place: SpoonsPlace): boolean {
  return beers.some(({ places }) => places[place] !== null);
}

export function spoonsBeerTitle(summary: SpoonsBeerSummary): string {
  return hasPrice(summary, "London") ? `${SPOONS_BEER_TITLE}, UK and London` : `${SPOONS_BEER_TITLE}, UK`;
}

export function spoonsBeerDescription(summary: SpoonsBeerSummary): string {
  const named = (["guinness", "carling", "stella-artois"] as const).flatMap((id) => summary.beers.find((beer) => beer.id === id) ?? []);
  const prices = named.map(({ label, middle: pence }) => `${label} ${formatPence(pence)}`).join(", ");
  const places = SPOONS_PLACES.filter((place) => place !== "Rest of England" && hasPrice(summary, place));
  const where = places.length ? `, and prices in ${new Intl.ListFormat("en-GB").format(places)}` : "";
  return `Wetherspoons pint prices at ${summary.pubCount} UK pubs${prices ? `: ${prices} in the middle pub` : ""}. See the cheapest and dearest pubs${where}.`;
}
