#!/usr/bin/env node
// Row cleanup for the Context.dev price lane, and the command that re-cleans a
// committed batch file in place:
//
//   node --conditions=react-server --import tsx \
//     scripts/harvest/uk-prices/contextDevRowCleanup.mjs data/ie_prices/batches/2026-12-25.jsonl
//
// The shared reader finds a price beside a label. A menu page often puts food,
// a heading, a tasting note or a drink from the next section beside it. This
// module drops what is not a drink and repairs a category only when the label
// itself names the drink. Every category is checked, cocktails and
// alcohol-free rows included. Re-cleaning a cleaned file changes nothing.

import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { categoryFor, hasFoodWords } from "../../../lib/harvest/ukPriceCrawl.ts";
import { namesZeroBeer } from "../../../lib/nonAlcoholicDrinks.ts";

export function compactContextDevMarkdown(markdown) {
  return String(markdown ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/\n[ \t]*\n(?:[ \t]*\n)*/g, "\n");
}

const META_LABEL = /^(?:contains|suitable for|vegetarian|vegan|allergen|allergens|dietary|gluten|adults need|v\/ve|vg|v)\b/i;
const BOILER_LABEL = /^(?:size\s*:|price\s*:|extra shot\b|large bottle\b|small bottle\b|bottle\b|btl\.?$|glass\b$)/i;
// A heading, a size, a country or a menu word, with no drink named.
const GENERIC_LABEL = /^(?:large|small|gls|nv|all|spirits|irish|martinis|minerals|single\s*\/\s*double|gold\s*\/\s*silver|or main|non-alcoholic|argentina|chile|spain|france|italy|ireland|usa)$/i;
// Menu food the shared lexicon does not hold, including a misspelt "sausages".
const EXTRA_FOOD = /\b(?:mushrooms?|beans|avocado|broccoli|tortelloni|ravioli|bacon|profiteroles?|coleslaw|saus+a?u?ges?|sharing plate|plate for (?:one|two)|dip|dressing|toast|eggs?|olives|hummus)\b/i;
// A tasting note sits beside the price of the wine named on the line above.
const TASTING_NOTE = /\b(?:aromas?|flavou?rs?|notes of|palate|bursting|showing|layered|refreshing|balanced|crisp|vibrant|elegant|lively|juicy|packed with|mouth|gooseberry|minerality|texture|initial sweet|harmonious|ripe)\b/i;
const COCKTAIL_MARKERS = /\b(coolers?|sours?|spritz|mule|martinis?|fizz|punch|smash|collins|highball|mojito|nojito|no-?jito|daiquiri|margarita|negroni|old fashioned|bramble|buck|french 75|appletini|aviation|manhattan|boulevardier|vieux carr[eé]|stormy|lemon drop|sex on the beach|colada|no-?lada|bellini|mimosa|bloody mary|cosmopolitan|paloma|toddy|long island|mocktails?)\b/i;
const BRAND_CATEGORY = [
  ["whisky", /\b(whisk(?:y|ey)|scotch|bourbon|single malt|single grain|single pot still|pot still|bushmills|black bush|jameson|tullamore|tyrconnell|connemara|dunville|fercullen|irishman|kilbeggan|knappogue|lambay|paddy|powers|redbreast|teeling|green spot|yellow spot|red spot|midleton|jura|whistlers?|writers['’]? tears|roe (?:&|and) co|slane|uais|busker|clonakilty|west cork|keepers heart|crested|jack daniel['’]?s|jim beam|woodford|bulleit|buffalo trace|maker['’]?s|johnn(?:ie|y) walker|j walker|chivas|glenmorangie|laphroaig|talisker|auchentoshan|haig|teachers|ballantines|black & white|canadian club|gentleman jack|wild turkey|sazerac|nikka|(?:bodega|bourbon|sherry|wine|madeira|port|rum|cognac|bordeaux|bordeux|black|triple) cask|sauternes)\b/i],
  ["gin", /\b(gin|gordon['’]?s|gordans|bombay|tanqueray|tanquaray|hendrick['’]?s|beefeaters?|drumshanbo|gunpowder|monkey 47|black ?water)\b/i],
  ["vodka", /\b(vodka|smirnoff|absolut|grey goose|istil|i-stil|belvedere|ketel|kettle one|tito['’]?s|ciroc|cîroc|stolichnaya)\b/i],
  ["rum", /\b(rum|bacardi|captain morgan|kraken|havana club|sailor jerry|malibu|diplomatico|diplomático|plantation|mount gay|goslings|bumbu)\b/i],
  ["shot", /\b(shot|shots|tequil+a|teqilla|sambuc+a|j[aä]e?germeister|jagerbomb|tequila rose|aftersho?ck|fireball|schnapps|baby guinness|b52|casamigos|jose cuervo|don julio|olmeca)\b/i],
];
const SPIRIT_CATEGORIES = new Set(["whisky", "gin", "vodka", "rum", "shot"]);
// Drinks with no category of their own. A shot of one is a shot; any other
// category is the page's section, not the drink.
const LIQUEUR = /\b(bailey['’]?s|cointreau|campari|kahlua|tia maria|pernod|ricard|drambuie|irish mist|cr[eè]me de menthe|midori|amaretto|disaronno|frangelico|southern comfort|aperol|pimm['’]?s|port|sherry|bristol cream|sandeman|sandman|vermouth|martini (?:rosso|bianco|extra dry|dry)|noilly|antica formula|limoncello|brandy|cognac|hennes+e?y|martell|courvoisier|r[eé]my ?martin|irish cream)\b/i;
const BEER_BRAND = /\b(beer|lager|ale|ipa|stout|pils(?:ner)?|cider|guinness|heineken|bulmers|corona|miller|beamish|desperados|coors|hop house|moretti|peroni|carlsberg|budweiser|smithwh?ick['’]?s|murphy['’]?s|rockshore|orchard thieves|kopp?[ae]rberg?|koppabourg|wkd|w\.k\.d|white claw|erdinger|paulaner|lomza|perla|modelo|stella|harp|madri|asahi|stonewell)\b/i;
const SOFT_BRAND = /\b(tonic|schweppes|fever[- ]?tree|fevertree|pellegrino|acqua panna|water|coke|coca[- ]cola|7 ?up|sprite|fanta|lucozade|cidona|club (?:orange|lemon)|red ?bull|monster|juices?|ginger ale|mixers?)\b/i;
const ALCOHOL_FREE_MARKER = /\b(?:virgin|mocktails?|nojito|no-?jito|no-?lada|shirley temple|\(na\)|na\b|cero|zero|(?<![\d.,])00)\b/i;
// The app counts a drink up to 0.5% ABV as alcohol-free.
const ALCOHOL_FREE_MAX_ABV = 0.5;
const VERMOUTH = /\bmartini (?:rosso|bianco|extra dry|dry)\b/i;
const WINE_WORDS = /\b(?:pinot|grigio|sauvignon|merlot|malbec|rioja|shiraz|chardonnay|prosecco|cabernet|tempranillo|ros[ée]\b(?<!\brose)|albari[nñ]o|viognier|picpoul)/i;
const COFFEE_WORDS = /\b(?:espresso|americano|latte|cappuc+h?ino|mocha|coffee|flat white|macchiato|cortado|hot chocolate|teas?)\b/i;
const GINGER_SOFT = /\b(?:ginger (?:ale|beer)|root beer)\b/i;

function cleanLabel(label) {
  if (typeof label !== "string") return "";
  return label.replace(/\\/g, " ").replace(/\s+/g, " ")
    .replace(/^[\s|_*–—-]+/, "").replace(/[\s|_*–—-]+$/, "").trim();
}

function brandCategory(label) {
  for (const [category, pattern] of BRAND_CATEGORY) if (pattern.test(label)) return category;
  return null;
}

function statesAlcohol(label) {
  return [...label.matchAll(/(?<![\d.,])(\d+(?:[.,]\d+)?)\s*%/g)]
    .some((match) => Number(match[1].replace(",", ".")) > ALCOHOL_FREE_MAX_ABV);
}

function isAlcoholFree(label) {
  return (namesZeroBeer(label) || ALCOHOL_FREE_MARKER.test(label)) && !statesAlcohol(label);
}

// A beer label that states its own measure decides the serving: "Gl. Guinness"
// is a glass (a half pint in Ireland), never the pint a blank serving implies.
const LABEL_SERVING = [
  ["half-pint", /\((?:glass|half)\)|^gl\.?\s|\bglass\b|\bhalf\b|½/i],
  ["bottle", /^btl\.?\s|\(bottle\)|\bbottles?\b|\bbtl\b|\b\d+\s?mls?\b|\bl\/n\b|\blong ?neck\b|\bcorona\b|\bperoni (?:gluten|gf)|\bperoni \(gf\)/i],
  ["pint", /\(pint\)|^pt\.?\s|\bpint\b/i],
];

function labelServing(label) {
  for (const [serving, pattern] of LABEL_SERVING) if (pattern.test(label)) return serving;
  return null;
}

function withCategory(row, category, label) {
  const cleaned = { ...row, category, drinkLabel: label };
  if (category !== "beer" && category !== "alcohol-free") return cleaned;
  const stated = labelServing(label);
  return stated ? { ...cleaned, servingSize: stated } : cleaned;
}

/** The category a label names, or null when it names none or more than one kind. */
function labelCategory(label) {
  if (VERMOUTH.test(label)) return "liqueur";
  if (COCKTAIL_MARKERS.test(label)) return "cocktail";
  if (WINE_WORDS.test(label)) return "wine";
  const spirit = brandCategory(label);
  if (spirit) return spirit;
  if (LIQUEUR.test(label)) return "liqueur";
  if (COFFEE_WORDS.test(label)) return "coffee";
  if (GINGER_SOFT.test(label)) return "soft-drink";
  if (BEER_BRAND.test(label)) return "beer";
  if (SOFT_BRAND.test(label)) return "soft-drink";
  return categoryFor(label, Math.floor(label.length / 2));
}

function isNotADrink(label, row) {
  if (!/[A-Za-z]/.test(label) || label.length < 2) return true;
  if (META_LABEL.test(label) || BOILER_LABEL.test(label) || GENERIC_LABEL.test(label)) return true;
  if (label.startsWith("(") || /[£€]\s?\d/.test(label)) return true;
  const bare = label.replace(/\([^)]*\)/g, " ");
  if (hasFoodWords(label) || EXTRA_FOOD.test(bare) || TASTING_NOTE.test(bare)) return true;
  if (/west coast cooler/i.test(label)) return true;
  if (/\b(fernet|limoncello)\b/i.test(label) && row.category === "wine" && !/spritz/i.test(label)) return true;
  if (/\([^)]*\/[^)]*\)/.test(label)) return true;
  return /\b(?:gin|vodka|whiskey|whisky|rum)\s+or\s+(?:gin|vodka|whiskey|whisky|rum)\b/i.test(label);
}

/** The category a row keeps when the page filed it as `category` and its label reads as `detected`, or null. */
function repairedCategory(category, detected, label) {
  // "Other" holds what the menu did not file: a named spirit gets its category, a cider stays put.
  if (category === "other") return SPIRIT_CATEGORIES.has(detected) ? detected : category;
  if (detected === "liqueur") {
    if (category === "shot") return category;
    if (category === "coffee" && /\b(?:coffee|hot chocolate)\b/i.test(label)) return category;
    if (category === "wine" && /\b(?:port|sherry|mulled)\b/i.test(label)) return category;
    return null;
  }
  if (detected === "cocktail") return "cocktail";
  if (category === "coffee" && detected === "shot" && /\b(?:coffee|espresso)\b/i.test(label)) return category;
  if (category === "whisky" && detected === "coffee" && /irish coffee/i.test(label)) return category;
  const spiritRepair = SPIRIT_CATEGORIES.has(detected) &&
    (SPIRIT_CATEGORIES.has(category) || category === "beer" || category === "wine" || category === "cocktail");
  return spiritRepair ? detected : null;
}

/** Drop boilerplate, food and ambiguous labels, and repair a category the label made obvious. */
export function cleanContextDevRow(row) {
  const label = cleanLabel(row.drinkLabel);
  if (isNotADrink(label, row)) return null;
  const category = row.category;
  // An alcohol-free row must say so, and never states a positive strength.
  if (isAlcoholFree(label)) return withCategory(row, category === "soft-drink" ? category : "alcohol-free", label);
  if (category === "alcohol-free") return null;
  const detected = labelCategory(label);
  if (!detected || detected === category) return withCategory(row, category, label);
  const repaired = repairedCategory(category, detected, label);
  return repaired ? withCategory(row, repaired, label) : null;
}

/** Re-clean one committed batch file. Returns the kept and dropped counts. */
function recleanBatchFile(file) {
  const lines = readFileSync(file, "utf8").split("\n").filter((line) => line.trim());
  const kept = [];
  let dropped = 0;
  for (const line of lines) {
    const cleaned = cleanContextDevRow(JSON.parse(line));
    if (cleaned) kept.push(JSON.stringify(cleaned));
    else dropped += 1;
  }
  writeFileSync(file, kept.length ? `${kept.join("\n")}\n` : "");
  return { kept: kept.length, dropped };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error("Name one or more batch files to re-clean.");
    process.exitCode = 2;
  }
  for (const file of files) {
    const { kept, dropped } = recleanBatchFile(file);
    console.log(`${file}: kept ${kept}, dropped ${dropped}`);
  }
}
