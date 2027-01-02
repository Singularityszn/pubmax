// Detects non-alcoholic / low-alcohol (0.0%–0.5% ABV) drinks from a pub's drink
// names, so the map can flag and filter the pubs that actually pour a proper
// alcohol-free pint (Lucky Saint, Guinness 0.0, Nanny State, "…Alcohol Free 0.5%").
// Pure + string-only, so it's fully covered by __tests__/nonAlcoholicDrinks.test.ts
// against real dataset drink names.
//
// Deliberately conservative: a bare "ERDINGER" is the ALCOHOLIC wheat beer, so we
// only match "Erdinger Alkoholfrei" — never the brand alone. Same idea for lager
// names that only count when paired with a "0".

export const NA_BRANDS: readonly string[] = [
  "lucky saint",
  "nanny state",
  "big drop",
  "mash gang",
  "days brewing",
  "beck's blue",
  "becks blue",
  "free damm",
  "erdinger alkoholfrei",
  "infinite session",
  "impossibrew",
  "st peter's without",
];

export const NON_ALCOHOLIC_QUALIFIER = /\b(?:alcohol[\s-]?free|non[\s-]?alcoholic|low[\s-]alcohol|zero[\s-]alcohol|0[.,]0\b|0[.,]5\s*%|(?<![\d.,])0\s*%|AF\b)/i;

export const ZERO_LABEL_BRAND = /(?:guinness|heineken|peroni|san miguel|corona|stella|birra moretti|estrella|madri|asahi)/;

const ZERO_WORD_BEER = /\b(?:guinness|heineken|peroni|san miguel|corona|stella|birra moretti|moretti|estrella|madr[ií]|asahi)(?:\s+(?:galicia|nastro azzurro|artois))?\s+[zc]ero\b/i;

// Only a whole product name can move a recorded beer into the zero category.
export function namedZeroProduct(label: string): boolean {
  return ZERO_WORD_BEER.exec(label)?.[0] === label;
}

const NA_PATTERNS: readonly RegExp[] = [
  NON_ALCOHOLIC_QUALIFIER,
  /^\s*nosecco\s*$/i,
  new RegExp(ZERO_LABEL_BRAND.source + "\\s*0", "i"),
];

export const LOW_NO_MAX_ABV = 0.5;

// A menu can call an 8% wine "low alcohol". Keep the percentage check
// consistent across the public price reader and the drink list.
export function contradictsLowNo(label: string): boolean {
  if (typeof label !== "string" || !label.includes("%")) return false;
  for (const match of label.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*%/g)) {
    if (Number(match[1]!.replace(",", ".")) > LOW_NO_MAX_ABV) return true;
  }
  return false;
}

/** A printed strength must be present. A second, higher strength rules it out. */
export function hasPrintedLowStrength(label: string): boolean {
  return /(?<![\d.,])0(?:[.,]\d+)?\s*%/.test(label) && !contradictsLowNo(label);
}

// Is a single drink name a non-alcoholic / low-no option?
export function isNonAlcoholicDrink(name: string): boolean {
  const raw = String(name ?? "");
  const lower = raw.toLowerCase();
  if (!lower.trim() || contradictsLowNo(raw)) return false;
  if (namedZeroProduct(raw) || NA_BRANDS.some((brand) => lower.includes(brand))) return true;
  return NA_PATTERNS.some((pattern) => pattern.test(raw));
}

/**
 * Search can also match a zero beer inside a longer description.
 * Keep these broader matches separate from `isNonAlcoholicDrink` because that rule also
 * selects published prices, which change only with a data rebuild.
 */
export function namesZeroBeer(name: string): boolean {
  return isNonAlcoholicDrink(name) || (ZERO_WORD_BEER.test(name) && !contradictsLowNo(name));
}

/** Makers that sell only alcohol-free spirits, aperitifs and wines. Menus often print the name alone. */
const ALCOHOL_FREE_MAKER = /\b(?:free\s?glider|seedlip|lyre['’]?s|clean\s?co|clean [grtv]|everleaf|pentire|ceder['’]?s|atopia|strykk|cale[nñ]o|crossip|feragaia|crodino|aecorn|mother root|three spirits?|sentia|bax botanics|nozeco|noughty(?! bear)|wild idol|oddbird|eins zwei zero)\b|^\s*botivo\b/i;

/** Gin and rum makers also sell a zero bottle. "0 25ml" is a strength, "0.7" is not. */
const ZERO_SPIRIT = /\b(?:tanqueray|gordon['’]?s|beefeater|warner['’]?s|whitley neill|captain morgan)(?:\s+[a-z]+){0,2}\s+(?:0|zero)(?![\w.,])/i;

/**
 * A name that cannot stand for the real drink: known alcohol-free, or by a maker of zero spirits and wines.
 * It only keeps a price out. "Nozeco with gin" matches too, so it never proves a drink is alcohol-free.
 */
export function maybeAlcoholFree(name: string): boolean {
  return isNonAlcoholicDrink(name) || hasPrintedLowStrength(name) || /\bzero[\s-]proof\b/i.test(name) ||
    ((ALCOHOL_FREE_MAKER.test(name) || ZERO_SPIRIT.test(name)) && !contradictsLowNo(name));
}

// Does this pub pour at least one non-alcoholic option?
export function hasNonAlcoholic(pintNames: readonly string[]): boolean {
  return pintNames.some((name) => isNonAlcoholicDrink(name));
}
