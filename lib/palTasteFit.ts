// How well a listed pub fits one person's own taste read.
//
// The fit is a soft weight on a pick the ask already allows. It never puts a
// pub in an area, inside a budget or past a hard requirement, and it never
// says anything about the pub that the pub's own record does not show. Every
// signal is the person's own: a drink they named or logged, a pub they rated,
// saved or keep going back to, and what they usually pay.
//
// Pure leaf: no I/O. The server reader is lib/palTaste.server.ts.

import { BEEN_HERE_LIST } from "@/lib/beenHere";
import type { PalTaste, PalTasteInput } from "@/lib/palTaste";

type TasteDrink = { name: string; said: "favourite" | "usual" | "logged" };

export type PalTasteFit = {
  drinks: readonly TasteDrink[];
  usualPintGbp: number | null;
  style: PalTaste["style"];
  loved: ReadonlySet<string>;
  notKeen: ReadonlySet<string>;
  regulars: ReadonlySet<string>;
  wishlist: ReadonlySet<string>;
  visited: ReadonlySet<string>;
};

/** What the ranker knows about one pub and this ask. */
export type TasteFitVenue = {
  id: string;
  drinkText?: string;
  cheapestPint?: string;
  pintPrice: number | null;
  budgetAsked: boolean;
};

const LOVED_RATING = 4;
const NOT_KEEN_RATING = 2;
const MIN_REGULAR_VISITS = 2;
const MAX_DRINKS = 6;
/**
 * Taste leans a pick, it does not choose the ask. At the same price a pub the
 * area names leads one near it by 10 or more, and a pint within budget is
 * worth 10, so the whole lean stays under both.
 */
const MAX_BOOST = 8;
/** A kind of drink is on nearly every list, so a name made only of these says nothing about a pub. */
const GENERIC_DRINK_WORDS = new Set([
  "a", "an", "the", "of", "and", "any", "my", "pint", "pints", "half", "halves", "glass", "bottle", "drink", "drinks",
  "beer", "beers", "lager", "lagers", "ale", "ales", "bitter", "stout", "cider", "ciders", "ipa", "wine", "wines",
  "pale", "craft", "real", "cask", "keg", "draught", "house", "red", "white", "rose", "cold", "cheap", "cheapest",
]);

/** "Guinness" and "Camden Pale Ale" name a drink. "Pint of lager" and "real ale" do not. */
function namesADrink(key: string): boolean {
  return key.split(" ").some((word) => word.length >= 3 && !GENERIC_DRINK_WORDS.has(word));
}
const NOT_KEEN_PENALTY = 15;

function words(text: string): string {
  return text.toLocaleLowerCase("en-GB").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function drinksOf(taste: PalTaste): TasteDrink[] {
  const seen = new Map<string, TasteDrink>();
  const add = (name: string | undefined, said: TasteDrink["said"]) => {
    const key = words(name ?? "");
    if (namesADrink(key) && !seen.has(key)) seen.set(key, { name: (name ?? "").trim(), said });
  };
  add(taste.declaredDrink, "favourite");
  for (const usual of taste.usuals) add(usual.drink, "usual");
  for (const drink of taste.drinks) add(drink, "logged");
  return [...seen.values()].slice(0, MAX_DRINKS);
}

/**
 * The person's read as pub ids and drink names the ranker can score.
 * `canonical` maps a stored id to the pub's current id, so a visit logged
 * before a merge still counts. Null when the read has nothing to lean on.
 */
export function buildPalTasteFit(
  taste: PalTaste | null,
  input: Pick<PalTasteInput, "diary" | "drops" | "saved">,
  canonical: (venueId: string) => string = (venueId) => venueId,
): PalTasteFit | null {
  if (!taste) return null;
  const visitDays = new Map<string, Set<string>>();
  const visit = (venueId: string, day: string) => {
    if (!venueId) return;
    const id = canonical(venueId);
    visitDays.set(id, (visitDays.get(id) ?? new Set()).add(day));
  };
  const newestRating = new Map<string, { rating: number; day: string }>();
  for (const entry of input.diary) {
    visit(entry.venueId, entry.visitedOn);
    if (entry.rating === null || !Number.isFinite(entry.rating)) continue;
    const id = canonical(entry.venueId);
    const prior = newestRating.get(id);
    if (!prior || prior.day < entry.visitedOn) newestRating.set(id, { rating: entry.rating, day: entry.visitedOn });
  }
  for (const drop of input.drops) visit(drop.venueId, drop.day);
  const visited = new Set(visitDays.keys());
  const wishlist = new Set<string>();
  for (const save of input.saved) {
    if (!save.venueId) continue;
    const id = canonical(save.venueId);
    if (save.listType === BEEN_HERE_LIST) visited.add(id);
    else wishlist.add(id);
  }
  for (const id of visited) wishlist.delete(id);
  const rated = (keep: (rating: number) => boolean) =>
    new Set([...newestRating].filter(([, value]) => keep(value.rating)).map(([id]) => id));
  const fit: PalTasteFit = {
    drinks: drinksOf(taste),
    usualPintGbp: taste.usualPintGbp,
    style: taste.style,
    loved: rated((rating) => rating >= LOVED_RATING),
    notKeen: rated((rating) => rating <= NOT_KEEN_RATING),
    regulars: new Set([...visitDays].filter(([, days]) => days.size >= MIN_REGULAR_VISITS).map(([id]) => id)),
    wishlist,
    visited,
  };
  const empty = fit.drinks.length === 0 && fit.usualPintGbp === null && visited.size === 0 && wishlist.size === 0;
  return empty ? null : fit;
}

const DRINK_SAID: Record<TasteDrink["said"], string> = {
  favourite: "your favourite",
  usual: "a usual of yours",
  logged: "a drink you log",
};

function listedDrink(venue: TasteFitVenue, drinks: readonly TasteDrink[]): TasteDrink | null {
  const list = ` ${words(`${venue.drinkText ?? ""} ${venue.cheapestPint ?? ""}`)} `;
  if (list.trim().length === 0) return null;
  return drinks.find((drink) => list.includes(` ${words(drink.name)} `)) ?? null;
}

/**
 * The weight a pub earns from this person's read, and the one line that says
 * why. A pub they rated low loses more than any taste signal can add back.
 */
export function tasteFitScore(venue: TasteFitVenue, fit: PalTasteFit): { score: number; reason: string | null } {
  if (fit.notKeen.has(venue.id)) return { score: -NOT_KEEN_PENALTY, reason: null };
  const signals: Array<{ score: number; reason: string | null }> = [];
  const drink = listedDrink(venue, fit.drinks);
  if (drink) signals.push({ score: 5, reason: `Lists ${drink.name}, ${DRINK_SAID[drink.said]}` });
  if (fit.wishlist.has(venue.id)) signals.push({ score: 4, reason: "On your saved list" });
  if (fit.style === "regular" && fit.regulars.has(venue.id)) signals.push({ score: 3, reason: "One of your regulars" });
  if (fit.loved.has(venue.id)) signals.push({ score: 3, reason: "You rated it highly" });
  if (!venue.budgetAsked && venue.pintPrice !== null && fit.usualPintGbp !== null && venue.pintPrice <= fit.usualPintGbp) {
    signals.push({ score: 2, reason: "No more than you usually pay" });
  }
  // Someone who mostly tries new pubs gets a known pub a little later.
  if (fit.style === "explorer" && fit.visited.has(venue.id)) signals.push({ score: -2, reason: null });
  const score = Math.min(MAX_BOOST, signals.reduce((sum, signal) => sum + signal.score, 0));
  return { score, reason: signals.find((signal) => signal.reason && signal.score > 0)?.reason ?? null };
}
