// Which rows of the bundled pint dataset may be read as a price TODAY.
//
// A price recorded under an operator that has since left the pub is not
// evidence of today's price. Such a row stays in the dataset as dated history,
// marked `price_superseded`, and every reader skips it: the grouping in
// lib/venues.ts (Tonight, the venue sheet, the Pint Index, plan evidence), the
// /about numbers and the map pin builder in scripts/build_slim_index.mjs.
//
// Plain ESM with a .d.mts sidecar so the TypeScript app and the .mjs build
// scripts read ONE rule.
//
// A marker that is present but malformed still retires the row: the marker is
// a claim that the figure is stale, and a stale figure shown as live is the
// worse error. `priceSupersededErrors` names what is wrong with it so a data
// fence can fail loudly.
//
// A published full pint may cost less than £2. Keep the lower bound for
// legacy prices and inferred servings, and keep the upper bound for all pints.
// A rejected figure does not remove the pub's amenities, website or photo.
//
// A bottle, a can or a half is a price, but never the pub's PINT price. The
// Pint Prices lane files "BOTTLED BEER" rows beside its pints, and an £8 bottle
// stood as a pub's pint on its sheet and pin. The row stays in the pub's price
// rows under its own name; only `isLivePintPriceRow` may give the pint figure.
// The serving rule is the comparable-pint one.
//
// A London row read only off the price site's borough map was never seen at
// the pub: neither the pub's own page on that site nor the pub's website showed
// it. Like an out-of-band row, it keeps the pub's story and gives no price.
//
// The UK price bundle answers to the same rule through `isLivePintBundleRow`.
// Its harvest filed a "~ 1/2 pint Tonic" line as beer, and that half stood as
// the pub's figure in the map list.

import { isComparablePintServing, isPintServingField } from "./comparablePint.mjs";
import { isBoardBeerPint } from "./boardBeerPint.mjs";
import { isHttpUrl } from "./httpUrl.mjs";
import { legacyPriceReadOnlyOffBoroughMap } from "./legacyPriceEvidence.mjs";

/** Default range for UK pint prices, including all estimates. */
export const PINT_PRICE_BAND_GBP = Object.freeze({ minGbp: 2, maxGbp: 12 });

export const PRICE_SUPERSEDED_REASONS = Object.freeze([
  // The operator that published the price left the pub: sold, closed or handed
  // to a new operator, on a day a public source states.
  "operator_change",
]);

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function isIsoDay(value) {
  return typeof value === "string" && ISO_DAY.test(value) && !Number.isNaN(Date.parse(value));
}

/** True when the row carries a `price_superseded` marker of any shape. */
export function isSupersededPriceRow(row) {
  const marker = row?.price_superseded;
  return marker !== undefined && marker !== null;
}

/**
 * True when the row's figure sits outside the pint band. A row with no figure
 * is unpriced, not implausible, so it answers false.
 */
export function isOutOfBandPriceRow(row) {
  const price = row?.price_gbp;
  if (typeof price !== "number" || !Number.isFinite(price)) return false;
  return price < PINT_PRICE_BAND_GBP.minGbp || price > PINT_PRICE_BAND_GBP.maxGbp;
}

/** True when the row may tell the pub's story: its amenities, website and photo. */
export function isCurrentVenueRow(row) {
  // The Golden Tooth replaced The Leconfield at 79 Green Lanes. The
  // previous operator's last trading day is unknown. Retain the original
  // Amstel observation without inventing a departure date for its marker.
  // https://broadsheet.com/london/articles/golden-tooth-pub-green-lanes
  if (row?.app_price_id === "app_price_001284" && row.pub_name === "The Leconfield") return false;
  return !isSupersededPriceRow(row);
}

/** True when the row may be read as a price today. */
export function isLivePriceRow(row) {
  return isCurrentVenueRow(row) && !isOutOfBandPriceRow(row) && !legacyPriceReadOnlyOffBoroughMap(row);
}

/** True when the row is a live price whose serving is a pint. The pub's pint figure is `isBeerPintPriceRow`, which also refuses cider. */
export function isLivePintPriceRow(row) {
  return isLivePriceRow(row) && isComparablePintServing({ measure: row.measure ?? undefined, cheapestPint: row.pint_name });
}

const OFFER = /\b(?:happy ?hours?|members?|membership|students?|vouchers?|coupons?|loyalty|offers?|deals?|promos?|promotions?|discounts?|from|only)\b/i;
const MULTIBUY = /\b(?:(?:two|three|\d+) ?for(?=\b|\d)|2 ?4 ?1\b|bogof\b|buy one\b)/i;
const DISCOUNT = /(?:%|£\d+(?:\.\d+)?|\d+p) ?off\b|\b(?:half price|save|redeem|(?:with|use|using|enter|show) (?:your |the |a )?code)\b/i;
const WITH_PURCHASE = /\b(?:buy(?:ing)?|purchases?|purchasing|order(?:ing)?|with\b.*\b(?:meals?|food|burgers?|pizzas?|mains?))\b/i;
const DAY_RESTRICTED = /\b(?:mon|tues?|weds?|thu(?:rs?)?|fri|sat|sun|(?:mon|tues|wednes|thurs|fri|satur|sun)days?|weekends?|weekdays?)\b/i;
const TIME_RESTRICTED = /\b(?:until|before|after|between|till|\d{1,2}(?::\d\d| ?[ap]m))\b/i;
const APP_PRICE = /\b(?:(?:with|via|using|on|in|through|show|use|download) (?:[\p{L}\d'’]+ ){0,3}app|app (?:price|exclusive|users?))\b/iu;
const OFFER_TERMS = [OFFER, MULTIBUY, DISCOUNT, WITH_PURCHASE, APP_PRICE, DAY_RESTRICTED, TIME_RESTRICTED];

/** A price condition can be written on the item or in its menu heading. */
function hasOfferTerms(value) {
  if (typeof value !== "string") return false;
  const words = value.replace(/[\s\p{Pd}]+/gu, " ");
  return OFFER_TERMS.some((pattern) => pattern.test(words));
}

// These words occur in product names as well as in time restrictions. Strip
// only the name fragment so a condition elsewhere in the label still counts.
function irishProductText(label) {
  if (typeof label !== "string") return label;
  // A product name can carry a number. A heading or a measure cannot use that exception.
  if (label.trim() === "6X") return "beer";
  if (/^nikka from the barrel$/i.test(label.trim())) return "whisky";
  return label.replace(/\bwadworth(?:['’]?s)?\s+6x\b/gi, "Wadworth")
    .replace(/\bafter hours (?=pale ale\b)/gi, "")
    .replace(/^\s*(?:mon ch[ée]ri|sun kissed|after 8)\s*$/i, "drink");
}

// An access or payment requirement can be the entire heading. "Club" alone
// occurs on everyday soft drinks, cocktails and spirits.
const IRISH_RESTRICTIONS = [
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

function irishOffer(text, serving = false) {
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
  const groupPrice = multiple.test(value) || (quantity.test(value) && (!serving || /\bfor\b|[€£]/i.test(value)));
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
  if (![row.package, row.servingSize, row.originalServing].every(plainIrishServing)) return true;
  return !plainIrishHeading(row.sourceSection) || irishOffer(row.sourceSection) || irishOffer(irishProductText(row.drinkLabel)) ||
    irishOffer(row.package) || irishOffer(row.servingSize, true) || irishOffer(row.originalServing, true);
}

/** A name without an offer condition or competing measure. */
export function namesSinglePint(label) {
  if (typeof label !== "string" || !/\p{L}/u.test(label)) return false;
  return !hasOfferTerms(label) && isComparablePintServing({ cheapestPint: label });
}

/** A full imperial pint as stated on a menu. A dispense method alone gives no size. */
export function isPrintedPintSize(size) {
  return typeof size === "string" && size.length <= 40 && /^(?:568\p{Zs}*ml|(?:1\p{Zs}*)?(?:pint|pt))(?:\p{Zs}*\(glass\))?$/iu.test(size);
}

/** Keep Irish menu spelling when an abbreviation already denotes a full pint. */
export function hasIrishPintSize(row) {
  return typeof row?.venueId === "string" && row.venueId.startsWith("venue-ie-") && isPrintedPintSize(row.servingSize);
}

// Check the original serving before other readers normalise a missing measure
// or a dispense method to "pint". Neither is evidence for the lower-price exception.
export function meetsPublishedPintBand(row) {
  const price = row.priceGbp;
  if (!isOutOfBandPriceRow({ price_gbp: price })) return true;
  if (row.assumedPint) return false;
  if (row.category !== "beer" || price <= 0 || price >= PINT_PRICE_BAND_GBP.minGbp ||
      Math.round(price * 100) / 100 !== price) return false;
  const update = row.lane === "publisher";
  if (!update && (row.standing !== "listed" || !["listing-site", "site-harvest", "drink-price-update"].includes(row.lane))) return false;
  const publisher = update ? row.source?.label : row.publisher;
  const url = update ? row.source?.url : row.sourceUrl;
  return typeof publisher === "string" && !!publisher.trim() && isHttpUrl(url) &&
    (hasIrishPintSize(row) || (typeof row.servingSize === "string" && /^(?:pint|568\s*ml|(?:1\s*)?pt)$/i.test(row.servingSize.trim()))) &&
    namesSinglePint(hasIrishPintSize(row) ? irishProductText(row.drinkLabel) : row.drinkLabel);
}

/**
 * True when a UK bundle row (lib/ukPriceBundle.ts) may give the pub's pint
 * figure: a beer row that `isLivePintPriceRow` reads as a pint, whose own
 * serving field is absent or states a pint.
 */
export function isLivePintBundleRow(row) {
  if (row?.category !== "beer" || row.menuOnly) return false;
  if (isOutOfBandPriceRow({ price_gbp: row.priceGbp })) return meetsPublishedPintBand(row);
  if (isBoardBeerPint(row.drinkLabel, row.servingSize)) return true;
  if (row.servingSize != null && !isPintServingField(row.servingSize) && !hasIrishPintSize(row)) return false;
  return isLivePintPriceRow({ price_gbp: row.priceGbp, pint_name: row.drinkLabel });
}

/** True when a UK bundle row is a live pint whose own serving field states a pint. */
export function isStatedLivePintBundleRow(row) {
  return !row?.assumedPint && (isPintServingField(row?.servingSize) || hasIrishPintSize(row)) && isLivePintBundleRow(row);
}

/** Every problem with a row's `price_superseded` marker; empty when it is sound or absent. */
export function priceSupersededErrors(row) {
  if (!isSupersededPriceRow(row)) return [];
  const marker = row.price_superseded;
  if (typeof marker !== "object" || Array.isArray(marker)) {
    return ["price_superseded must be an object"];
  }
  const errors = [];
  if (!PRICE_SUPERSEDED_REASONS.includes(marker.reason)) {
    errors.push(`price_superseded.reason must be one of ${PRICE_SUPERSEDED_REASONS.join(", ")}`);
  }
  if (typeof marker.operator !== "string" || !marker.operator.trim()) {
    errors.push("price_superseded.operator must name the operator that left");
  }
  if (!isIsoDay(marker.left_on)) {
    errors.push("price_superseded.left_on must be the YYYY-MM-DD day a source states the operator left");
  }
  if (typeof marker.evidence !== "string" || !marker.evidence.trim()) {
    errors.push("price_superseded.evidence must say what the sources state");
  }
  if (
    !Array.isArray(marker.evidence_urls) ||
    marker.evidence_urls.length === 0 ||
    !marker.evidence_urls.every((url) => typeof url === "string" && url.startsWith("https://"))
  ) {
    errors.push("price_superseded.evidence_urls must be one or more https URLs");
  }
  if (!isIsoDay(marker.recorded_on)) {
    errors.push("price_superseded.recorded_on must be the YYYY-MM-DD day the marker was written");
  }
  return errors;
}
