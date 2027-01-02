// Derive a DrinkCategory from a free-text drink label (E5 colour system).
// ---------------------------------------------------------------------------
// A FeedItem carries `drink` as a free-text string ("Guinness", "House red",
// "Negroni") — never a structured category. The feed's colour language needs a
// category to pick an accent, so this maps the text onto the closed taxonomy.
//
// HONESTY is the contract: this returns `null` when the text gives NO confident
// signal, so the caller can fall back to the honest beer/brass base rather than
// fabricate a category the data doesn't support (WCAG-adjacent: never assert a
// meaning the data can't back). Matching is conservative — a curated keyword set
// per category, whole-word where a substring would over-match — and returns the
// FIRST category whose keywords hit, in a deliberate order (specific spirits and
// wine before the broad "beer" net) so "wine" never loses to a stray "ale".
//
// Pure + browser-safe: no imports beyond the taxonomy type. Fully unit-tested.

import {
  drinkSubtypeFromText,
  drinkBrandCategoryAtStart,
} from "@/lib/drinkSubtypes";
import type { DrinkCategory } from "@/lib/drinks";

export const COFFEE_KEYWORDS: readonly string[] = [
  "coffee",
  "latte",
  "cappuccino",
  "flat white",
  "americano",
  "mocha",
  "espresso",
  "macchiato",
  "cortado",
  "matcha",
];

// Ordered keyword table. Order matters: the first category with a hit wins, so
// the more specific / less ambiguous families are checked before the broad
// "beer" bucket (which would otherwise swallow "ginger beer", "root beer"…).
// Bare "red"/"white" are NOT wine keywords: they steal "flat white". Use
// "house red", "red wine", grape names, etc. instead. Coffee sits after vodka
// so "espresso martini" stays a spirit.
// Keywords are lowercase; matched as whole words against a normalised label.
const CATEGORY_KEYWORDS: Array<[DrinkCategory, readonly string[]]> = [
  [
    "wine",
    [
      "wine",
      "house red",
      "house white",
      "red wine",
      "white wine",
      "large red",
      "large white",
      "glass of red",
      "glass of white",
      "rose",
      "rosé",
      "merlot",
      "malbec",
      "rioja",
      "shiraz",
      "syrah",
      "cabernet",
      "sauvignon",
      "chardonnay",
      "pinot",
      "prosecco",
      "champagne",
      "cava",
      "sherry",
      "port",
    ],
  ],
  [
    "whisky",
    [
      "whisky",
      "whiskey",
      "scotch",
      "bourbon",
      "rye",
      "islay",
      "speyside",
      "dram",
    ],
  ],
  // Vodka before gin so "espresso martini" is not stolen by gin's "martini".
  ["vodka", ["vodka", "moscow mule", "espresso martini"]],
  [
    "gin",
    ["gin", "g&t", "gin and tonic", "gin & tonic", "negroni", "martini"],
  ],
  ["rum", ["rum", "mojito", "daiquiri", "pina colada", "piña colada", "rhum"]],
  [
    "cocktail",
    [
      "cocktail",
      "cocktails",
      "spritz",
      "aperol",
      "margarita",
      "cosmopolitan",
      "mai tai",
      "old fashioned",
      "manhattan",
      "sour",
      "highball",
      "punch",
      "sangria",
    ],
  ],
  ["shot", ["shot", "shots", "sambuca", "tequila", "jägerbomb", "jagerbomb", "jager", "jäger"]],
  // No-alcohol and daytime lanes sit above the broad beer net so "ginger beer"
  // / "root beer" stay soft-drink when the label says so, and coffee never
  // collapses into other. Spirits/cocktail (incl. espresso martini) already won
  // above.
  [
    "alcohol-free",
    [
      "alcohol-free",
      "alcohol free",
      "alcoholfree",
      "0.0",
      "0.0%",
      "af pint",
      "af beer",
      "non-alcoholic beer",
      "non alcoholic beer",
      "heineken 0.0",
      "guinness 0.0",
    ],
  ],
  [
    "soft-drink",
    [
      "soft drink",
      "soft drinks",
      "soda",
      "cola",
      "coke zero",
      "coca-cola zero",
      "coca cola zero",
      "diet coke",
      "coca-cola light",
      "still water",
      "coke",
      "pepsi",
      "lemonade",
      "ginger beer",
      "root beer",
      "squash",
      "juice",
      "tonic water",
      "sparkling water",
    ],
  ],
  ["coffee", COFFEE_KEYWORDS],
  [
    "beer",
    [
      "beer",
      "pint",
      "pints",
      "lager",
      "ale",
      "ipa",
      "stout",
      "porter",
      "bitter",
      "pilsner",
      "guinness",
      "cider",
      "pale",
      "session",
      "draught",
      "draft",
    ],
  ],
];

// Whole-word test for a keyword inside a normalised label. Multi-word keywords
// ("gin and tonic") are matched as a substring on word boundaries. Guards against
// "red" matching inside "shredded" while still catching "House red".
function hasKeyword(label: string, keyword: string): boolean {
  if (!label.includes(keyword)) return false;
  if (keyword.includes(" ")) return true;
  // Word boundary either side (or string edge). The dot of "0.0" is the only
  // regex metachar a keyword holds.
  const re = new RegExp(`(^|[^a-z0-9])${keyword.replaceAll(".", "\\.")}([^a-z0-9]|$)`, "i");
  return re.test(label);
}

// Whole beer labels from the UK menus whose colour or style alone would say wine or cocktail.
// Never match a fragment: "red" in "House red" must still mean wine.
function labelKey(text: string): string {
  return text.toLowerCase().replace(/['’]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

const AMBIGUOUS_BEERS = new Set([
  "Black Lodge Red Bats With Teeth", "Blue Moon Belgian White", "Boon Geuze Lambic Sour",
  "Boon Kriek Fruited Cherry Sour", "Bowness Bay Raven Red", "Campervan Foeder Sour Red",
  "Chimay Red", "Chimay Red Cap", "Chimay White", "Chimay White Tripel", "Conwy Autumn Red",
  "Delirium Red", "Enville White", "Exmoor Red", "Exmoor White Tail", "Gloop Sour Melted Tropical Creamsicle",
  "Goffs White Knight", "Gravity Well Planetary Sour Leyton 4.6%", "Hawkshead Red", "Hopback Red Ember",
  "Huyghe Brouwerij Delirium Red", "Huyghe Delerium Red", "Isle of Skye Red", "Lancaster Red",
  "Long White Cloud", "Ludlow Red Dawn", "Mad Squirrel Red Dawn", "Mahou Red", "Meantime Yakima Red",
  "Moorhouse's White Witch", "Orbit Tzaziki Sour", "Orkney Red MacGregor", "Ossett White Rat",
  "Peerless Red Rocks", "Pilot Peach Melba Sour", "Pilot Philly Table Sour", "Portobello Autumn Red",
  "Portobello White City", "Rasberry Sour", "Rat Brewery White Rat Nitro",
  "Red Berry Rhapsody Fruit Smoothie Sour Siren", "Rooster's Rhode Island Red", "Runaway Rhubarb Hibiscus Sour",
  "Saint Monday x Holy Goat Totem of Skulls Cherry Sour", "Southwark Routemaster Red", "Tempest Long White Cloud",
  "Titanic White Star", "Twickenham Autumn Red", "Twickenham Red Sky", "Vale Red Kite",
  "Vault City Brewing Iron Brew Sour", "Vault City Brewing Raspberry Sour",
  "Vault City Double Scoop Mango Pineapple Passionfruit Sorbet Smoothie Sour", "Vault City Iron Brew Sour",
  "Vedett White", "Welbeck Abbey Red Feather", "West Munich Red", "Whitby White", "White Rat",
].map(labelKey));

function knownBeerLabel(text: string): boolean {
  return /\b(?:red|white|sour)\b/i.test(text) && AMBIGUOUS_BEERS.has(labelKey(text));
}

/**
 * Map a free-text drink label onto the drink taxonomy, or `null` when the text
 * carries no confident signal. Never guesses: an unrecognised label ("a memory",
 * "", "the usual") yields null so the caller falls back honestly.
 */
function categoryFromKeywords(drink: string): DrinkCategory | null {
  // Menus also write a 0.0 beer as "0,0", "0-0" and "0'0".
  const label = drink.trim().toLowerCase().replace(/(?<![a-z0-9])0[^a-z0-9]0(?![a-z0-9])/g, "0.0");
  if (!label) return null;
  if (knownBeerLabel(label)) return "beer";

  for (const [category, keywords] of CATEGORY_KEYWORDS) {
    for (const keyword of keywords) {
      if (hasKeyword(label, keyword)) return category;
    }
  }
  return null;
}

export function drinkCategoryFromText(
  drink: string | null | undefined,
): DrinkCategory | null {
  if (typeof drink !== "string") return null;
  const category = categoryFromKeywords(drink);
  if (category) return category;

  // Preserve every ordered top-level decision above. Only labels the legacy
  // table cannot classify fall through to subtype/brand knowledge, allowing
  // real price strings such as "AMSTEL" and "BACARDI" to reach their family.
  return drinkSubtypeFromText(drink)?.category ?? null;
}

const KEYWORDS_LONGEST_FIRST = CATEGORY_KEYWORDS
  .flatMap(([category, keywords]) => keywords.map((keyword) => [category, keyword] as const))
  .sort((left, right) => right[1].length - left[1].length);

type DrinkKeywordSpan = { start: number; end: number; category: DrinkCategory };

/**
 * Where a lowercase text names a drink, as non-overlapping spans. A compound
 * keyword claims its words before a shorter one can ("ginger beer" is a soft
 * drink and never also a beer; "espresso martini" is vodka and never also gin).
 */
export function drinkKeywordSpans(text: string): DrinkKeywordSpan[] {
  if (knownBeerLabel(text)) return [{ start: 0, end: text.length, category: "beer" }];
  const spans: DrinkKeywordSpan[] = [];
  let label = text;
  for (const [category, keyword] of KEYWORDS_LONGEST_FIRST) {
    // The map reads every pub's drink as it loads, and few labels hold any one keyword.
    if (!label.includes(keyword)) continue;
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const whole = new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "g");
    for (const match of label.matchAll(whole)) {
      spans.push({ start: match.index, end: match.index + keyword.length, category });
    }
    label = label.replace(whole, " ".repeat(keyword.length));
  }
  return spans.sort((left, right) => left.start - right.start);
}

/**
 * Every category a text names, not just the first, so two categories come
 * back only when the text names two drinks.
 */
export function drinkCategoriesInText(
  text: string | null | undefined,
): Set<DrinkCategory> {
  const found = new Set<DrinkCategory>();
  if (typeof text !== "string") return found;
  for (const span of drinkKeywordSpans(text.trim().toLowerCase())) found.add(span.category);
  if (found.size === 0) {
    const fallback = drinkBrandCategoryAtStart(text) ?? drinkSubtypeFromText(text)?.category;
    if (fallback) found.add(fallback);
  }
  return found;
}
