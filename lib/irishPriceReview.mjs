import { measureNamedInDrinkText } from "./drinkMeasureText.mjs";
import { hasOfferTerms, irishProductText, isPrintedPintSize } from "./priceRowEligibility.mjs";

// An access or payment requirement can be the entire heading. "Club" alone
// occurs on everyday soft drinks, cocktails and spirits.
const IRISH_RESTRICTIONS = [
  /\b(?:supplements?|surcharges?|add ?ons?)\b/i,
  /\b(?:minimum|min\.?|spend|when|whenever|required|requires|conditional|upon|receipt of|proof of)\b/i,
  /\bwith\s+(?:(?:a|an|any|every|your|our|each|the)\s+)?(?:starters?|courses?|desserts?|orders?|purchases?|lunch(?:es)?|breakfasts?|dinners?|specials?|food|snacks?)\b/i,
  /\b(?:room ?(?:key|card)s?|key ?cards?|card ?holders?|proof of|subject to|eligible|qualifying)\b/i,
  /\b(?:show|present|presentation of|valid|with|using|your|club|loyalty) (?:\p{L}+ ){0,3}(?:cards?|id)\b/iu,
  /\b(?:payments?|(?:paid|pay(?:ing|able)?) (?:in|by|with|via|using|through|at|on)|contactless|cashless)\b|\b(?:cash|card|group|staff|residents?|guests?|club)['’]?s? (?:rates?|prices?|specials?)\b/i,
  /\b(?:hotel guests?|for (?:our )?(?:residents?|guests?|staff)|bookings?|reservations?|pre ?book(?:ed|ing)?)\b/i,
  /\b(?:with|for|on|per|including|included with|as part of) (?:\p{L}+ ){0,4}(?:stays?|accommodation|room nights?|attendees?|delegates?|participants?|residents?|guests?|diners?|visitors?|pass holders?|staff|employees?|workers?)\b/iu,
  /\(\s*for\s+[^()]+\)/i,
  /\b(?:weeknights?|early bird|pre theatre|limited time|bottomless brunch|set menu|(?:\d+|two|three) courses?|included in|packages?|bundles?)\b/i,
];

function irishOffer(text) {
  if (typeof text !== "string") return false;
  // Look for both ends of a clock range before removing punctuation.
  // A single number such as COCKTAILS 15.00 can be a shared menu price.
  const hours = /\b(?:[01]?\d|2[0-3])(?:[.:h][0-5]\d)?\s*(?:[ap]\.?m\.?)?\s*(?:\p{Pd}|to|until|till)\s*(?:[01]?\d|2[0-3])(?:[.:h][0-5]\d)?\s*(?:[ap]\.?m\.?)?\b/iu;
  const clock = /\b(?:[01]?\d|2[0-3])(?:[.:h][0-5]\d)?\s*[ap]\.?\s*m\b|\b(?:[01]?\d|2[0-3])[h:][0-5]\d\b/iu;
  if (hours.test(text) || clock.test(text) || /\bonwards?\b/i.test(text)) return true;
  const value = text.replace(/\bw\s*\/\s*/gi, "with ").replace(/[\s\p{Pd}_]+/gu, " ").trim();
  if (/^(?:bottles?|cans?|bottled beers?|canned beers?|draught|on tap|draft) only$/i.test(value)) return false;
  const event = /\b(?:during|until|while|whenever|kick off|final whistle|(?:match|game) ?(?:days?|nights?)|live (?:sport|matches|games))\b/i;
  const quantity = /(?<![\p{L}\d.€£/⁄])(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|[2-9]|[1-9]\d+)\s*(?:for(?=\b|\d)|[x×](?!\p{L})|(?:pints?|pts?|beers?|drinks?|bottles?|cans?|cocktails?|shots?|glasses?|pitchers?)\b|[\p{L} ]{1,40}\sfor\s(?:€|\d|one\b))/iu;
  const admission = /\b(?:tickets?|ticketed|ticket\s?holders?|wristbands?|guest\s?list|pass\s?holders?|admission|entry fee|(?:valid|show|present|with) (?:a |your )?pass)\b/i;
  const multiple = /(?:\b(?:pints?|pts?|glasses?|bottles?|cans?|drinks?|beers?|shots?|cocktails?)\s*(?:[x×]|for)|(?:^|[^\p{L}\d])x|×)\s*(?:[2-9]|[1-9]\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/iu;
  const groupPrice = multiple.test(value) || quantity.test(value);
  return hasOfferTerms(value) || event.test(value) || admission.test(value) || groupPrice ||
    IRISH_RESTRICTIONS.some((rule) => rule.test(value)) ||
    /(?:€\s*\d+(?:[.,]\d{1,2})?|\d+\s*(?:c|cents?|euro|€))\s*off\b/i.test(value);
}

// The menu reader drops a heading after resolving the serving. Accept plain
// drink categories here. Keep unfamiliar qualifications in the raw evidence
// until someone has checked what the quoted price includes.
const IRISH_MENU_WORDS = new Set((
  "and or the on by of bar restaurant drinks drink menu list house world irish american alco pops alcopops craft local " +
  "classic classics signature signatures specials suggested serves premium selection " +
  "usa japanese german belgian canadian scottish tonic spritzer spritzers " +
  "draught draughts draft drafts tap taps cask casks keg kegs bottled bottle bottles cans can canned " +
  "packaged only pint pints glass glasses splits long neck beer beers ale ales stout stouts lager lagers " +
  "ipa pale cider ciders wine wines white whites red reds rose sparkling fortified dessert champagne " +
  "prosecco bubbles port ports spirits spirit cognac cognacs brandy bourbon schnapps tequila tequilla " +
  "vodka rum gin gins whisky whiskies whiskey whiskeys scotch poitin poitins liqueur liqueurs liquers " +
  "cream creams shot shots cocktail cocktails mocktails spritz spritzs barrel barrell aged " +
  "non alcoholic alcohol free zero low no soft mixer mixers hot cold coffee coffees tea teas juices water"
).split(" "));

function plainIrishHeading(text) {
  if (text == null || text === "") return true;
  if (typeof text !== "string") return false;
  if (/^(?:the bridge classics|twisted classics|midleton distillery premium collection)$/i.test(text.trim())) return true;
  const words = text.trim().toLowerCase().normalize("NFKD").replace(/[\p{M}'’]/gu, "")
    .replace(/^(cocktails?)\s+€?\d{1,2}[.,]\d{2}$/, "$1")
    .split(/[\s\p{Pd}&/+,()]+/u).filter(Boolean);
  return words.length > 0 && words.every((word) => IRISH_MENU_WORDS.has(word));
}

// Package and serving columns survive as a single unit in a menu. A price
// qualification in one of the other columns must not disappear in that step.
const IRISH_SERVING_WORDS = new Set((
  "not size specified stated unknown on tap taps house real craft beer beers ale ales lager lagers " +
  "draft drafts draught draughts cask casks keg kegs glass glasses btl btls bottle bottles bottled " +
  "can cans canned tin tins packaged and or only long neck longneck ln stubby quarter half third " +
  "schooner pot cup shot shots measure measures single double jug pitcher carafe snipe split " +
  "small medium regular large pint pints pt pts fl oz ml cl l millilitre millilitres centilitre centilitres litre litres"
).split(" "));

function plainIrishServing(value) {
  if (value == null || value === "") return true;
  if (typeof value !== "string") return false;
  const text = value.trim().toLowerCase().normalize("NFKC");
  if (!text || /^(?:unknown|size not stated|not stated|not specified|[12][\/⁄]3)$/.test(text)) return true;
  const words = text.replace(/\d+(?:[.,]\d+)?/g, " ").split(/[\s\p{Pd}&/⁄+,()[\]]+/u).filter(Boolean);
  return words.length > 0 && words.every((word) => IRISH_SERVING_WORDS.has(word));
}

const PACKAGED = /\b(?:packaged|multi[\s\p{Pd}]*packs?)\b/iu;
const BOTTLE_ALIAS = /\b(?:btls?|long[\s\p{Pd}]*necks?|stubby|stubbies|splits?)\b/iu;
export const IRISH_DRAUGHT = /\b(?:draughts?|drafts?|taps?|casks?|kegs?)\b/i;

export function irishContainer(text) {
  if (typeof text !== "string") return null;
  const bottle = BOTTLE_ALIAS.test(text) || /\b(?:bottles?|bottled)\b/i.test(text);
  const can = /\b(?:cans?|canned|tins?)\b/i.test(text);
  if ((bottle && can) || PACKAGED.test(text)) return "bottle or can";
  return bottle ? "bottle" : can ? "can" : null;
}

function conflictingPackage(row) {
  const units = [row.originalServing, row.servingSize, row.package];
  const label = typeof row.drinkLabel === "string" ? row.drinkLabel : "";
  if (PACKAGED.test(label)) return true;
  const section = IRISH_DRAUGHT.test(row.sourceSection) ? null : irishContainer(row.sourceSection);
  if (["beer", "cider", "alcohol-free"].includes(row.category) && BOTTLE_ALIAS.test(label) &&
      section !== "bottle" && !units.some((unit) => irishContainer(unit) === "bottle")) return true;
  // A glass may already have a recorded half-pint measure. Never default one to a pint.
  if (row.category === "beer" && /\b(?:glass(?:es)?|nips?)\b/i.test(label) &&
      !units.some((unit) => typeof unit === "string" && !isPrintedPintSize(unit.trim()) &&
        (measureNamedInDrinkText(unit) || /\b(?:glass|quarter)\b|¼|\d\s*(?:ml|cl|l)\b/i.test(unit)))) return true;
  // Combining "Pint" and "Glass" must not erase a bottled or canned heading.
  return section !== null &&
    units.some((unit) => typeof unit === "string" && /\bglass(?:es)?\b/i.test(unit));
}

/** An ordinary batch may contain menu-only prices or unlabelled price columns.
 * Offers and conflicting sizes stay in the source archive for review. */
export function needsIrishPriceReview(row) {
  if (row.menuOnly !== undefined && row.menuOnly !== true) return true;
  if (row.priceColumn !== undefined) {
    if (!Number.isSafeInteger(row.priceColumn) || row.priceColumn < 1) return true;
    for (const value of [row.originalServing, row.servingSize, row.package]) {
      if (value != null && (typeof value !== "string" || !/^(?:unknown|size not stated|not stated|not specified)?$/i.test(value.trim()))) return true;
    }
    if (row.assumedPint || row.sizeBasis === "user-default-pint") return true;
  }
  if ([row.conditional, row.conditions, row.terms, row.offer].some((value) =>
    typeof value === "string" ? value.trim().length > 0 : !!value)) return true;
  if (![row.package, row.servingSize, row.originalServing].every(plainIrishServing) || conflictingPackage(row)) return true;
  return !plainIrishHeading(row.sourceSection) || irishOffer(row.sourceSection) || irishOffer(irishProductText(row.drinkLabel)) ||
    irishOffer(row.sourceOutlet) || irishOffer(row.package) || irishOffer(row.servingSize) || irishOffer(row.originalServing);
}
