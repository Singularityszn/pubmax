// Concierge intent policy: the mood, area, group size and budget rules that
// read a free-text night request.

import { QUIET_TERMS } from "@/lib/concierge/quietTerms";
import { roundAmount, withoutRoundAmount } from "@/lib/concierge/roundBudget";
import { CONCIERGE_MOODS, type ConciergeIntent, type ConciergeMood } from "@/lib/concierge/rank";
import placeNames from "@/lib/ask/placeNames.generated.json";
import { hasSportsIntent } from "@/lib/concierge/sportsIntent";
import { palPlaceInQuery } from "@/lib/palPlaces";
import { LONDON_BOROUGH_NAMES } from "@/lib/londonBoroughNames.mjs";

/** The cap a "cheap" request means. */
const CHEAP_PINT_GBP = 6;

/** The default when the request does not name a group. */
export const DEFAULT_GROUP_SIZE = 2;

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
};

const MOOD_TERMS: Record<Exclude<ConciergeMood, "sports">, RegExp> = {
  balanced: /\b(?:balanced|bit of everything|anything)\b/i,
  quiet: QUIET_TERMS,
  lively: /\b(?:lively|buzzing|party|atmosphere)\b/i,
  cosy: /\b(?:cosy|cozy|snug|fireside)\b/i,
  garden: /\b(?:garden|outside|outdoor|sunny)\b/i,
  riverside: /\b(?:riverside|river|waterside|by the water)\b/i,
  date: /\b(?:date|romantic)\b/i,
  food: /\b(?:food|dinner|eat|meal)\b/i,
  cocktails: /\b(?:cocktail|cocktails|mixed drinks)\b/i,
  heritage: /\b(?:heritage|historic|history|old pub)\b/i,
};

export function defaultKnownAreas(): string[] {
  const seen = new Set<string>();
  const areas: string[] = [];
  for (const area of [...placeNames.nightAreas, ...LONDON_BOROUGH_NAMES.map((name) => ({ name, aliases: [] }))]) {
    for (const label of [area.name, ...area.aliases]) {
      const trimmed = label.trim();
      const key = trimmed.toLocaleLowerCase("en-GB");
      if (!trimmed || seen.has(key)) continue;
      seen.add(key);
      areas.push(trimmed);
    }
  }
  return areas;
}

/** Explicit request constraints, before a caller supplies a default group size. */
export function conciergeConstraintsInText(
  text: string,
  knownAreas: readonly string[],
): Omit<ConciergeIntent, "groupSize"> & { groupSize?: number } {
  const mood = CONCIERGE_MOODS.filter((candidate) => candidate === "sports"
    ? hasSportsIntent(text) : MOOD_TERMS[candidate].test(text));
  const numericGroup = text.match(/\b(\d{1,2})\s+(?:of us|people|friends|mates|pax)\b/i)?.[1]
    ?? text.match(/\b(?:for|group of|we(?:'re| are))\s+(\d{1,2})\b(?![.,]\d|\s*(?:pounds?|quid|pints?|pubs?|stops?|drinks?)\b)/i)?.[1];
  const wordGroup = text.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+(?:of us|people|friends|mates|pax)\b/i)?.[1]
    ?? text.match(/\b(?:for|group of|we(?:'re| are))\s+(one|two|three|four|five|six|seven|eight|nine|ten|twelve)\b/i)?.[1];
  const parsedGroup = numericGroup ? Number(numericGroup) : wordGroup ? (NUMBER_WORDS[wordGroup.toLowerCase()] ?? DEFAULT_GROUP_SIZE) : undefined;
  const groupSize = parsedGroup === undefined ? undefined : Math.min(20, Math.max(1, parsedGroup));
  const area = deterministicAreaInText(text, knownAreas);
  const total = roundAmount(text);
  const round = total === undefined ? undefined : { pence: total, people: parsedGroup && parsedGroup <= 20 ? parsedGroup : null };
  const pintLimit = round ? roundPintLimit(withoutRoundAmount(text)) : extractExplicitBudget(text);
  const explicitBudget = round?.people
    ? Math.min(Math.floor(round.pence / round.people) / 100, pintLimit ?? Infinity) : pintLimit;
  const maxPintPrice = explicitBudget !== undefined
    ? explicitBudget
    : /\b(?:not pricey|cheap(?:est)?|budget|inexpensive|affordable)\b/i.test(text)
      ? CHEAP_PINT_GBP
      : undefined;
  return {
    mood,
    ...(round ? { round } : {}),
    ...(groupSize !== undefined ? { groupSize } : {}),
    ...(area ? { area } : {}),
    ...(maxPintPrice !== undefined ? { maxPintPrice } : {}),
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractAreaPhrase(text: string): string | undefined {
  const areaMatch = text.match(
    /\b(?:near|around|in)\s+([\p{L}][\p{L}' .-]*?)(?=\s+(?:for|with|under|below|max|not)\b|\s*,|[.!?]|$)/iu,
  );
  const area = areaMatch?.[1]?.trim().replace(/\s+/g, " ");
  return area || undefined;
}

/**
 * A cap word before a figure: "under", "below", "max", "up to". Alone it says
 * nothing about money: "under 10 minutes", "max 4 pubs" and "up to 8 of us"
 * all carry one, so every budget pattern below also needs a currency word.
 */
const BUDGET_CAP = String.raw`\b(?:under|below|max(?:imum)?|up to)`;
const BUDGET_FIGURE = String.raw`(\d+(?:\.\d{1,2})?)`;
/** A unit after the figure that makes it a count, a time or a distance. */
const NOT_MONEY_UNIT = String.raw`(?!\.?\d|\s*(?:min|mins|minutes?|hours?|hrs?|km|kms|miles?|stops?|pubs?|bars?|people|friends|mates|pax|of us)\b)`;
/** A currency word after the figure: "7 quid", "6 pounds", "6 a pint". */
const MONEY_AFTER = String.raw`\s*(?:quid|pounds?|gbp|(?:a|per)\s+pint)\b`;

const BUDGET_PATTERNS: readonly RegExp[] = [
  // "under £7", "max £5", "up to £6.50"
  new RegExp(`${BUDGET_CAP}\\s*£\\s*${BUDGET_FIGURE}${NOT_MONEY_UNIT}`, "i"),
  // "under 7 quid", "below 6 pounds", "max 6 a pint"
  new RegExp(`${BUDGET_CAP}\\s*${BUDGET_FIGURE}${MONEY_AFTER}`, "i"),
  // "£6 or less", "£6 max"
  new RegExp(`£\\s*${BUDGET_FIGURE}\\s*(?:or less|max)\\b`, "i"),
  // "6 quid or less", "6 quid max"
  new RegExp(`${BUDGET_FIGURE}\\s*(?:quid|pounds?)\\s*(?:or less|max)\\b`, "i"),
];

export function roundPintLimit(text: string) {
  const strict = text.match(/\b(?:under|below|less than)\s*(?:£\s*(\d+(?:\.\d{1,2})?)|(\d+(?:\.\d{1,2})?)\s*(?:quid|pounds?))/i);
  return strict ? (Math.round(Number(strict[1] ?? strict[2]) * 100) - 1) / 100 : extractExplicitBudget(text);
}

export function extractExplicitBudget(text: string): number | undefined {
  let explicitBudget: string | undefined;
  for (const pattern of BUDGET_PATTERNS) {
    explicitBudget = text.match(pattern)?.[1];
    if (explicitBudget) break;
  }
  if (!explicitBudget) return undefined;
  const n = Number(explicitBudget);
  if (!Number.isFinite(n)) return undefined;
  return Math.min(15, Math.max(3, n));
}

/** A preposition directly before an area: "in Shoreditch", "near Soho". */
const AREA_PREPOSITION_BEFORE = /\b(?:in|near|around|at)\s+$/iu;

/**
 * Nouns a bare area names a night out with: "a Shoreditch crawl", "Soho pubs",
 * "a Shoreditch pub-crawl". A singular "pub" or "bar" is left out, because
 * "the Angel pub" names a venue, not the area.
 */
const AREA_NIGHT_NOUNS = /^\s+(?:pub[\s-]+crawls?|crawls?|pubs|bars|drinks|pints?)\b/iu;

/**
 * Longer London place names that start with a known area's word but are not
 * that area: "in Victoria Park" is not Victoria.
 */
const PLACES_THAT_ARE_NOT_KNOWN_AREAS = [
  "Victoria Park",
  "Camden Passage",
  "Richmond Park",
  "Greenwich Park",
  "Clapham Common Road",
  "Angel Islington",
] as const;

/**
 * The area a request plans in. A known area named after "in", "near",
 * "around" or "at" wins, so "in Shoreditch tonight" is Shoreditch. So does a
 * request that is only the area's name, and a known area directly before a
 * night-out noun, so "a Shoreditch crawl" is Shoreditch. At each position the
 * longest label named there is read, in any case, so "in Camden Town" is
 * Camden Town and "in victoria park" is the place, not Victoria. The first
 * area named wins. A known area named anywhere else is not read as the area:
 * "a crawl along the Victoria line" plans across London.
 */
export function deterministicAreaInText(
  text: string,
  knownAreas: readonly string[],
): string | undefined {
  return firstKnownAreaNamedIn(text, knownAreas) ?? palPlaceInQuery(text)?.name ?? extractAreaPhrase(text);
}

function firstKnownAreaNamedIn(
  text: string,
  knownAreas: readonly string[],
): string | undefined {
  const longestAt = new Map<number, { label: string; known: boolean }>();
  const labels = [
    ...knownAreas.map((label) => ({ label: label.trim(), known: true })),
    ...PLACES_THAT_ARE_NOT_KNOWN_AREAS.map((label) => ({ label, known: false })),
  ];
  for (const { label, known } of labels) {
    if (!label) continue;
    const pattern = new RegExp(`\\b${escapeRegExp(label)}\\b`, "giu");
    for (const match of text.matchAll(pattern)) {
      const current = longestAt.get(match.index);
      if (!current || label.length > current.label.length) {
        longestAt.set(match.index, { label, known });
      }
    }
  }
  const whole = text.trim().replace(/[.!?]+$/u, "").trim().toLocaleLowerCase("en-GB");
  for (const [index, { label, known }] of [...longestAt].sort(([a], [b]) => a - b)) {
    if (!known) continue;
    const after = text.slice(index + label.length);
    if (
      whole === label.toLocaleLowerCase("en-GB")
      || AREA_NIGHT_NOUNS.test(after)
      || AREA_PREPOSITION_BEFORE.test(text.slice(0, index))
    ) {
      return label;
    }
  }
  return undefined;
}
