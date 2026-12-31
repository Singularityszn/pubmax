import { isCobblersHotSpecial, isPrintedCellarTitle, isReviewedIrishServing, isReviewedWinterWarmer } from "./irishMenuReadings.ts";
import { conflictingIrishPint } from "./irishServing.ts";
import { openDataSourceUrl } from "./harvest/sourcePolicy.ts";
import { hasOfferTerms, irishProductText } from "./priceRowEligibility.mjs";

// An access or payment requirement can be the entire heading. "Club" alone
// occurs on everyday soft drinks, cocktails and spirits.
const IRISH_RESTRICTIONS = [
  /(?<!\bno )\b(?:supplements?|surcharges?)\b/i,
  /\baddons?\b/i,
  /\b(?:minimum|min\.?|spend|when|whenever|required|requires|conditional|upon|receipt of|proof of)\b/i,
  /\b(?:with|to) (?:(?:a|an|any|every|your|our|each|the) )?(?:meals?|mains?|starters?|courses?|desserts?|orders?|purchases?|lunch(?:es)?|breakfasts?|dinners?|specials?|food|snacks?)\b/i,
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
  // An instruction can put the price in a separate column. A beer style
  // does not prove that the instruction is part of the product name.
  const signedAmount = /\+\s*(?:(?:[€£]|eur|gbp)\s*)?(?:\d+(?:[.,]\d+)?|[.,]\d+)(?:cents?|c|p|eur(?:os?)?|gbp)?\b/i;
  const paidAddition = signedAmount.test(value) || /\b(?:add(?:ing)?|upgrades?|upgrading)\b/i.test(value) ||
    (/\b(?:added|upgraded)\b/i.test(value) &&
      /(?:[€£]|\b(?:eur|gbp))\s*\d|\d\s*(?:[€£]|(?:eur(?:os?)?|gbp|cents?|c|p)\b)|\bfor (?:an? )?(?:extra )?\d/i.test(value));
  return hasOfferTerms(value) || event.test(value) || admission.test(value) || groupPrice || paidAddition ||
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

// The date, drink and price must identify one reading. Reject additional serving or offer conditions.
function reviewedIrishTitle(row) {
  if (row.observedAt !== "2026-12-29" || row.sourceSection !== undefined || row.sourceOutlet !== undefined ||
      row.package !== undefined || row.menuOnly !== undefined || row.priceColumn !== undefined ||
      row.country !== "IE" || row.currency !== "EUR") return false;
  const { venueId, host, sourceUrl, category, drinkLabel, servingSize, priceEur } = row;
  if (venueId === "venue-ie-n446785628" && host === "fidelitybar.ie" && sourceUrl === "https://www.fidelitybar.ie/menu") {
    return category === "beer" && servingSize === "Pint" && row.assumedPint === true &&
      row.sizeBasis === "user-default-pint" && row.originalServing === null &&
      ((drinkLabel === "WHIPLASH – SETTING SUN" && priceEur === 8) ||
        (drinkLabel === "WHIPLASH – MUTINY AFTER MIDNIGHT" && priceEur === 7.9));
  }
  if (row.originalServing !== undefined || row.assumedPint !== undefined || row.sizeBasis !== undefined) return false;
  return matchesIrishPrintedTitle(row);
}

function matchesIrishPrintedTitle(row) {
  const { venueId, host, sourceUrl, category, drinkLabel, servingSize, priceEur } = row;
  if (venueId === "venue-ie-w555548153" && host === "thomasconnollysligo.com") {
    if (category === "beer" && sourceUrl === "https://www.thomasconnollysligo.com/draught-bottle-menu") {
      return drinkLabel === "After hours Hazy Pale Ale - 4.2%" &&
        ((servingSize === "Glass" && priceEur === 4) || (servingSize === "Pint" && priceEur === 6.6));
    }
    return category === "whisky" && sourceUrl === "https://www.thomasconnollysligo.com/whiskey-menu" &&
      servingSize === undefined && drinkLabel === "Nikka Whisky from The Barrel" && priceEur === 18;
  }
  if (servingSize !== undefined) return false;
  if (venueId === "venue-ie-n12170327422" && host === "theshelbourne.com" &&
      sourceUrl === "https://theshelbourne.com/wp-content/uploads/2026/11/No27-Bar-And-Lounge-Winter-Drinks-Menu-2026.pdf") {
    return (category === "whisky" && drinkLabel === "Nikka from The Barrel, Japan" && priceEur === 11 && row.sourcePage === 8) ||
      (category === "cocktail" && drinkLabel === "The After 8" && priceEur === 19 && row.sourcePage === 4);
  }
  return venueId === "venue-ie-n10601110758" && host === "cafeenseine.ie" && sourceUrl === "https://www.cafeenseine.ie/menus/" &&
    category === "cocktail" && drinkLabel === "MON AMOUR" && priceEur === 15;
}

// These complete menu names contain an age, "from", or text that resembles a day.
// A separate heading, qualifier or price condition must still pass the usual checks.
function offerInIrishName(row) {
  const { category, drinkLabel, servingSize } = row;
  if (reviewedIrishTitle(row) || isPrintedCellarTitle(row)) return false;
  if (category === "beer" && servingSize === "Pint" && drinkLabel === "WAYWARD SUN") return false;
  if (category === "whisky" && servingSize === "35.5ml" &&
    (drinkLabel === "Green Spot 7-9 Year Old" || drinkLabel === "Nikka from the Barrel - Blended")) return false;
  if (category === "wine" && servingSize === "Bottle" &&
    drinkLabel === "2021 Stéphane Ogier, ‘Mon Village’, Côte-Rôtie (v)") return false;
  if (servingSize === undefined) {
    if (category === "cocktail" && drinkLabel === "Lugh Celtic God, Master Warrior of the Sun") return false;
    if (category === "wine" &&
      drinkLabel === "Vigneti Cenci, ‘La Via della Seta’ Satèn Brut, Franciacorta, Italy (v) (o)") return false;
  }
  return irishOffer(irishProductText(drinkLabel));
}

export function isIrishPintListing(row) {
  return row.sourceType === "guinndex-ie" || row.sourceType === "pubhub-ie";
}

// A price report, a listing check and a page read can all have different dates.
function invalidDirectoryPint(row) {
  if (!isIrishPintListing(row)) {
    return row.host === "guinndex.ai" || row.host === "pubhub.ie" ||
      /^https?:\/\/(?:www\.)?(?:guinndex\.ai|pubhub\.ie)(?:[/:?#]|$)/i.test(row.sourceUrl);
  }
  const ref = typeof row.osmId === "string" && /^(node|way|relation)\/([1-9]\d*)$/.exec(row.osmId);
  if (!ref || row.venueId !== `venue-ie-${ref[1][0]}${ref[2]}` || typeof row.name !== "string" || !row.name.trim() ||
      row.country !== "IE" || row.currency !== "EUR" || row.confidence !== "reported" || row.priceGbp !== undefined ||
      row.category !== "beer" || row.drinkLabel !== "Guinness" || row.servingSize !== "Pint" ||
      row.originalServing !== (row.sourceType === "pubhub-ie" ? "568 ml pint" : "pint") ||
      row.assumedPint !== undefined || row.sizeBasis !== undefined || row.menuOnly !== undefined ||
      row.package !== undefined || row.priceColumn !== undefined || row.sourceOutlet !== undefined ||
      row.sourceSection !== undefined || !Number.isFinite(row.priceEur) || row.priceEur <= 0 ||
      Math.round(row.priceEur * 100) / 100 !== row.priceEur ||
      typeof row.readAt !== "string" || typeof row.observedAt !== "string" || typeof row.sourceUrl !== "string") return true;
  const recorded = Date.parse(row.observedAt);
  const read = Date.parse(row.readAt);
  if (!Number.isFinite(recorded) || !Number.isFinite(read) || recorded > read ||
      new Date(recorded).toISOString().slice(0, 10) !== row.observedAt || new Date(read).toISOString() !== row.readAt) return true;
  try {
    const url = openDataSourceUrl(row.sourceType, row.sourceUrl);
    return url.href !== row.sourceUrl || row.host !== url.hostname;
  } catch {
    return true;
  }
}

/** An ordinary batch may contain menu-only prices or unlabelled price columns.
 * Offers and conflicting sizes stay in the source archive for review. */
export function needsIrishPriceReview(row) {
  if (invalidDirectoryPint(row)) return true;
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
  if (![row.package, row.servingSize, row.originalServing].every(plainIrishServing) && !isReviewedIrishServing(row)) return true;
  if (conflictingIrishPint(row)) return true;
  if ((isCobblersHotSpecial(row) || !plainIrishHeading(row.sourceSection)) && !isReviewedWinterWarmer(row)) return true;
  return irishOffer(row.sourceSection) || offerInIrishName(row) ||
    irishOffer(row.sourceOutlet) || irishOffer(row.package) || irishOffer(row.servingSize) || irishOffer(row.originalServing);
}
