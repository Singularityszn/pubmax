import { bridgwaterTariff } from "@/lib/datedMenuServings";
import { namedComparisonDrinkKey } from "@/lib/namedComparisonDrinkKey";
import { isBranchBeerMenu, isNamedDirectoryPint, isTapBoardCategory, isUnmeasuredPinPint } from "@/lib/branchPriceSource";
import { isComparablePintServing, isPintServingField } from "../../lib/comparablePint.mjs";
import { isLivePintBundleRow } from "../../lib/priceRowEligibility.mjs";
import { isCiderLabel } from "@/lib/beerPintServing";

/** The key a venue's own reading of one drink category is filed under. */
export function ownReadingKey(venueId, category) {
  return `${venueId}|${category}`;
}

// Cider shares the public "other" category with aperitifs and hot drinks.
// Only its pint listings need the more specific comparison below.
export function listingReadingKey(row) {
  const ciderPint = row.category === "other" && isPintServingField(row.servingSize) && isCiderLabel(row.drinkLabel);
  return ownReadingKey(row.venueId, ciderPint ? "cider-pint" : row.category);
}

/**
 * The newest day each venue's own prices of each drink category were read:
 * the curated pint on record, or any listed row the pub's own site or a
 * reviewed publish gave. Keyed by `ownReadingKey`.
 */
export function ownReadingDays(heldRows, curatedDays) {
  const days = new Map(curatedDays);
  function record(key, day) {
    if (day && !(days.get(key) >= day)) days.set(key, day);
  }
  for (const row of heldRows) {
    if (row.standing !== "listed" || (row.lane !== "site-harvest" && row.lane !== "drink-price-update")) continue;
    if (row.menuOnly) {
      // Retire older directory reports for the categories covered by this full club
      // tariff. These prices belong on the venue menu, outside public rankings.
      if (row.lane === "site-harvest" && row.venueId === bridgwaterTariff.venue &&
          row.sourceUrl === bridgwaterTariff.url && row.observedAt === bridgwaterTariff.observedAt) {
        const day = row.observedAt.slice(0, 10);
        if (row.category === "beer" && row.servingSize === "Pint") record(ownReadingKey(row.venueId, "beer"), day);
        if (row.category === "other" && row.servingSize === "Pint") record(ownReadingKey(row.venueId, "cider-pint"), day);
        if (row.category === "wine" && row.servingSize === "187ml") record(ownReadingKey(row.venueId, "wine"), day);
      }
      continue;
    }
    if (row.category === "beer" && !pricesAPin(row)) continue;
    const day = typeof row.observedAt === "string" ? row.observedAt.slice(0, 10) : "";
    record(ownReadingKey(row.venueId, row.category), day);
    // A listed cider pint can coexist with a newer bottle or half. Preserve
    // the operator's priority when the new reading gives no measure.
    if (row.category === "other" && isComparablePintServing({ cheapestPint: row.servingSize }) &&
        (typeof row.drinkLabel !== "string" || !row.drinkLabel.trim() ||
        isPintServingField(row.servingSize) || isCiderLabel(row.drinkLabel))) {
      record(ownReadingKey(row.venueId, "cider-pint"), day);
    }
  }
  return days;
}

/** True when a bundle row could price a map pin. */
export function pricesAPin(row) {
  return isPintServingField(row.servingSize) && isLivePintBundleRow(row);
}

// A Pub Exchange entry for another named beer does not describe the
// branch's entire menu. A generic pint or a Guinness quote is not a gap.
function otherExchangePint(row, sourceId) {
  return sourceId === "pubexchange-uk" && row.publisher === "The Pub Exchange" &&
    /^https:\/\/thepubexchange\.com\/pubs\/[a-z0-9-]+\/?$/.test(row.sourceUrl) &&
    row.category === "beer" && row.servingSize === "Pint" && typeof row.drinkLabel === "string" &&
    namedComparisonDrinkKey(row.drinkLabel) && !/guinness/i.test(row.drinkLabel);
}

/** Keep the partial source only while it supplies every dated pint at this pub.
 * A direct price or a second source rules out a supplement in either order. */
export function recordDatedPin(row, sourceId, priced, solePartialSource) {
  if (!pricesAPin(row)) return;
  const key = ownReadingKey(row.venueId, row.category);
  const guinnessReport = sourceId === "guinness-map-uk" && row.publisher === "The Guinness Map" &&
    row.drinkLabel === "Guinness" && row.servingSize === "Pint";
  const partial = guinnessReport || otherExchangePint(row, sourceId);
  if (partial && !priced.has(key)) solePartialSource.set(key, sourceId);
  else if (!partial || solePartialSource.get(key) !== sourceId) solePartialSource.delete(key);
  priced.add(key);
}

/**
 * The keys whose price on record could already price a map pin: a
 * held listed row that `pricesAPin`, or a curated pint in `curatedPinned`.
 */
export function pinnedReadingKeys(heldRows, curatedPinned) {
  const keys = new Set(curatedPinned);
  for (const row of heldRows) {
    if (row.standing === "listed" && pricesAPin(row)) keys.add(ownReadingKey(row.venueId, row.category));
  }
  return keys;
}

// Exact spellings on a rotating board and the matching branch menu.
// Keep the original labels in the evidence and never infer a flavour or size.
const spoonersNames = new Map([
  ["Becks Blue 0.1%", "Beck's Blue - Alcohol free"],
  ["Brewdog Punk AF 0.5%", "BrewDog Punk AF - Low alcohol"],
  ["Corona Cero", "Corona Cero - Alcohol free"],
  ["Erdinger Alkoholfrei 0.5%", "Erdinger Alkoholfrei - Low alcohol"],
  ["Fierce Brewery Iron Brew", "Fierce Iron Brew"],
  ["Guinness Zero 0.1%", "Guinness 0.0 - Alcohol free"],
  ["Gwynt y Ddraig Black Dragon Cider", "Gwynt Y Ddraig Black Dragon"],
  ["Heineken 0.0", "Heineken 0.0 - Alcohol free"],
  ["Kopparberg Alcohol Free Strawberry & Lime 0.1%", "Kopparberg Strawberry & Lime - Alcohol free"],
  ["Lilley's Cherries & Berries Cider", "Lilleys Cider Cherries & Berries"],
  ["Lilley's Mango Cider", "Lilleys Cider Mango"],
  ["Lilley's Gladiator Cider", "Lilleys Cider Gladiator"],
  ["Lilley's Bee Sting Cider", "Lilleys Cider Bee Sting"],
  ["Lilley's Peach Cider", "Lilleys Cider Peach"],
  ["Lilley's Pina Colada Cider", "Lilleys Cider Pina Colada"],
  ["Lilley's Tropical Cider", "Lilleys Cider Tropical"],
  ["Lilley's Rhubarb Cider", "Lilleys Cider Rhubarb"],
  ["Lilley's Raspberry Lemonade Cider", "Lilleys Cider Raspberry Lemonade"],
  ["Nethergate Growling Dog Tropical IPA", "Growling Dog Tropical IPA"],
  ["Siren craft Brewery Paloma Gose", "Siren Paloma Gose"],
  ["Snails Bank Raspberry Ripple Cider", "Snails Bank Raspberry Ripple"],
  ["Snails Bank Rhubarb Cider", "Snails Bank Rhubarb"],
  ["Thatchers Apple & Blackcurrant (keg) Cider", "Thatchers Apple & Blackcurrant"],
  ["Thatchers Blood Orange (keg) Cider", "Thatchers Blood Orange"],
  ["Thatchers Cloudy Lemon (keg)", "Thatchers Cloudy Lemon"],
  ["Thatchers Stan's Cheddar Valley Cider", "Stan's Cheddar Valley"],
  ["Thistly Cross Whisky Cask Cider", "Whisky Cask"],
  ["Westons Old Rosie (2019) Cider", "Westons Old Rosie Cloudy Cider"],
  ["Westons Old Rosie Cider", "Westons Old Rosie Cloudy Cider"],
  ["Brewdog Punk AF - Low Alcohol 0.5%", "BrewDog Punk AF - Low alcohol"],
  ["Camden Town Brewery Camden Hells", "Camden Hells"],
  ["Firece Iron Brew", "Fierce Iron Brew"],
  ["Indian Brewery Company Juicy Mango", "Indian Juicy Mango"],
  ["Kirkstall Brewery Kirkstall Judicious", "Kirkstall Judicious"],
  ["Kirstall Judicious", "Kirkstall Judicious"],
  ["Koppaberg Strawberry And Lime (Alcohol Free) 0.5%", "Kopparberg Strawberry & Lime - Alcohol free"],
  ["Loch Lomand Zoom Time", "Loch Lomond Zoom Time"],
  ["Nethergate Brewery Growling Dog Tropical Ipa", "Growling Dog Tropical IPA"],
  ["Nethergate Growling dog Tropical IPA", "Growling Dog Tropical IPA"],
  ["Oakham Ales Oakham Citra", "Oakham Citra"],
]);

function rememberServing(servings, key, day) {
  if (key && (!servings.has(key) || day > servings.get(key))) servings.set(key, day);
}

/** Match only a printed drink and its serving. The tap board spells $umo as Sumo. */
function boardServingKey(row) {
  const label = row.drinkLabel?.normalize("NFKD").toLowerCase()
    .replace(/^mad squirrel \$umo$/, "mad squirrel sumo").replace(/[^a-z0-9]/g, "");
  if (!label || !row.servingSize?.trim()) return null;
  return label + "|" + row.servingSize.trim().toLowerCase();
}

function partialBoard(row) {
  if (row.lane !== "site-harvest") return null;
  if (row.publisher === "realalefinder.com" && /^https:\/\/www\.realalefinder\.com\/beerboard\/\?[a-z0-9-]+$/.test(row.sourceUrl)) {
    return "rotating";
  }
  // Belhaven's pub landing page names its featured everyday pints. A drinks
  // menu, a different product line or a missing measure is not that list.
  if (row.category === "beer" && row.publisher === "belhaven.co.uk" && /^https:\/\/www\.belhaven\.co\.uk\/pubs\/[a-z0-9-]+\/[a-z0-9-]+\/?$/.test(row.sourceUrl) &&
      row.servingSize === "Pint" && /^(?:Carling|Belhaven Best|Tennent['’]?s)$/i.test(row.drinkLabel)) return "featured";
  return null;
}

/** An incomplete list can retain distinct menu servings. A full price list
 * in the same category takes precedence, whichever input comes first. */
export function beerBoardServings(heldRows, curatedDays) {
  const boards = new Map();
  const other = new Set();
  for (const row of heldRows) {
    if (row.standing !== "listed" || !isTapBoardCategory(row.category)) continue;
    const id = ownReadingKey(row.venueId, row.category);
    if (other.has(id) || curatedDays.has(id)) continue;
    const key = boardServingKey(row);
    const kind = partialBoard(row);
    const board = boards.get(id);
    if (!key || !kind || (board && board.kind !== kind)) {
      other.add(id);
      boards.delete(id);
      continue;
    }
    const servings = board?.servings ?? new Map();
    const day = row.observedAt?.slice(0, 10) ?? "";
    rememberServing(servings, key, day);
    if (kind === "rotating") {
      const alias = spoonersNames.get(row.drinkLabel);
      if (alias) rememberServing(servings, boardServingKey({ ...row, drinkLabel: alias }), day);
      // The branch identifies the can but omits its volume. A different
      // explicit volume remains a distinct serving.
      if (row.category === "beer" && row.servingSize === "440ml Can") {
        rememberServing(servings, boardServingKey({ ...row, servingSize: "Can" }), day);
      }
    }
    boards.set(id, { kind, servings });
  }
  return boards;
}

function branchMenu(sourceId, row) {
  return ((sourceId === "spooners-uk" && row.publisher === "Spooners") ||
    (sourceId === "pintchecker-uk" && row.publisher === "Pintchecker")) &&
    isBranchBeerMenu(row.sourceUrl, row.publisher);
}

function canSupplement(board, sourceId, row) {
  if (!board) return false;
  if (board.kind === "rotating") {
    if (branchMenu(sourceId, row)) return true;
    return row.category === "beer" && sourceId === "guinness-index-uk";
  }
  if (board.kind !== "featured" || row.category !== "beer") return false;
  // Every featured beer is a pint. An unmeasured menu row can fill a
  // missing beer, but the same product must keep the operator's price.
  if (sourceId === "pinpint-uk" && row.menuOnly && isUnmeasuredPinPint(row)) {
    const pint = boardServingKey({ ...row, servingSize: "Pint" });
    return !!pint && !board.servings.has(pint);
  }
  return isNamedDirectoryPint(row) &&
    ((sourceId === "guinndex-uk" && row.publisher === "Guinndex") ||
      (sourceId === "cheapestpint-uk" && row.publisher === "Cheapest Pint"));
}

/** Keep only the missing named branch servings. No supplemental amount can price a pin. */
export function datedListing(row, sourceId, previousSnapshot, baselineDays, beerBoards) {
  const baseline = baselineDays.get(listingReadingKey(row));
  const board = beerBoards.get(ownReadingKey(row.venueId, row.category));
  const day = typeof row.observedAt === "string" ? row.observedAt.slice(0, 10) : "";
  // A cans-only board sets no pint baseline. It can still replace an
  // earlier price for the very same can, without displacing other drinks.
  if (day && board?.kind === "rotating" && branchMenu(sourceId, row) &&
      board.servings.get(boardServingKey(row)) > day) return null;
  if (baseline && day && baseline > day) {
    if (!canSupplement(board, sourceId, row)) return null;
    const serving = boardServingKey(row);
    if (!serving || board.servings.has(serving)) return null;
    return { ...row, menuOnly: true };
  }
  return sourceId === "guinness-index-uk" && previousSnapshot ? { ...row, menuOnly: true } : row;
}
