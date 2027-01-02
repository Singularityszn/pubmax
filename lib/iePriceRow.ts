import { UK_PRICE_BUNDLE_DRINK_LABEL_MAX } from "@/lib/bundleDrinkFields";
import { isIrishPintListing, needsIrishPriceReview } from "@/lib/irishPriceReview.mjs";
import { isPrintedPintSize } from "@/lib/priceRowEligibility.mjs";
import { isListedMenuRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { isBeerPintBundleRow, isCiderLabel, listedBeerPintRow } from "@/lib/beerPintServing";
import { irishServing } from "@/lib/irishServing";
import { drinkFromPriceUpdate, reviewedDrinkItemId } from "@/lib/drinkPriceUpdates";
import { irishBeerPintKey, irishPintName, printedIrishPintName } from "@/lib/newestBeerPrice";
import { NA_BRANDS, ZERO_LABEL_BRAND } from "@/lib/nonAlcoholicDrinks";
import { beerForPrice, comparisonBeerName } from "@/lib/beers";
import { priceObservationSupersedes } from "@/lib/priceObservationDate";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

function pintProduct(row: Record<string, unknown>) {
  if (typeof row.drinkLabel !== "string" || !row.drinkLabel.trim()) return false;
  if (row.category === "beer") return true;
  if (row.category !== "other" && row.category !== "alcohol-free" && row.category !== "cider") return false;
  const label = row.drinkLabel.toLowerCase().replaceAll("’", "'").replace(/\s+/g, " ").trim();
  if (/\b(?:ginger beer|vinegar|cocktail|mocktail|wine|ros[eé]|prosecco|gin|vodka|rum|whisk[e]?y|liqueur)\b/u.test(label)) return false;
  const product = label.replace(/\b(?:alcohol[ -]?free|non[ -]?alcoholic|(?:zero|no|low)[ -]?alcohol|draught|draft|on tap|zero|cero|af|abv|0(?:[.,][05])?)\b%?/g, " ")
    .replace(/[()]/g, " ").replace(/\s+/g, " ").trim();
  if (row.category === "cider" || isCiderLabel(label) || isCiderLabel(product)) return true;
  if (row.category !== "alcohol-free") return false;
  return !!beerForPrice(product) || NA_BRANDS.includes(product) || ZERO_LABEL_BRAND.exec(product)?.[0] === product ||
    /^(?:cronins|erdinger|fierce mild extra pale|heineken 00|moretti|stella artois|estrella galicia|peroni nastro azzurro)$/.test(product) ||
    /\b(?:beer|lager|stout|ale|porter|pilsner|ipa)\b/.test(product);
}

export function iePriceRow(value: unknown): UkPriceBundleRow | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const price = typeof row.priceEur === "number" ? row.priceEur : row.priceGbp;
  if (typeof row.venueId !== "string" || typeof price !== "number" || !Number.isFinite(price) ||
      typeof row.category !== "string" || typeof row.observedAt !== "string" || typeof row.sourceUrl !== "string") return null;
  // The raw receipt stays in the batch. A display that cannot show an offer's
  // terms must not show the price, even if the column alone would be valid.
  if (needsIrishPriceReview(row)) return null;
  // Unlabelled price columns do not establish a pint.
  const column = row.priceColumn;
  if (column !== undefined && (typeof column !== "number" || !Number.isSafeInteger(column) || column < 1)) return null;
  // The directory ticket says "pint" or "568 ml pint". The batch keeps the
  // original wording. Both validated measures denote one printed pint.
  const directoryPint = isIrishPintListing(row);
  const { servingSize, ...evidence } = column !== undefined
    ? { servingSize: "unknown", priceColumn: column }
    : directoryPint ? { servingSize: "Pint" } : irishServing(row, pintProduct(row));
  return {
    venueId: row.venueId,
    name: typeof row.name === "string" ? row.name : null,
    category: row.category === "cider" ? "other" : row.category,
    priceGbp: price,
    lane: row.sourceType === "getpint" || directoryPint ? "listing-site" : "site-harvest",
    standing: "listed",
    ...(row.menuOnly === true || column != null ? { menuOnly: true } : {}),
    sourceUrl: row.sourceUrl,
    publisher: typeof row.host === "string" ? row.host.trim() || null : null,
    observedAt: row.observedAt,
    basis: null,
    sampleSize: null,
    ...(typeof row.drinkLabel === "string" ? { drinkLabel: row.drinkLabel } : {}),
    ...(servingSize ? { servingSize } : {}),
    ...evidence,
  };
}

// An unmarked legacy item can be a stated pint. A recorded absence overrides that convention.
function statesPint(source: Record<string, unknown>) {
  if ([source.originalServing, source.package].some((value) => typeof value === "string" && isPrintedPintSize(value.trim()))) return true;
  return source.originalServing === undefined &&
    (source.sizeBasis === undefined || source.sizeBasis === "printed") &&
    (source.assumedPint === undefined || source.assumedPint === false);
}

function redundantPintCopies(copies: Iterable<UkPriceBundleRow[]>, stated: Set<UkPriceBundleRow>) {
  const redundant = new Set<UkPriceBundleRow>();
  for (const group of copies) {
    if (group.length < 2) continue;
    const inferred = group.find((row) => row.assumedPint);
    if (!inferred) continue;
    const measured = group.filter((row) => stated.has(row));
    const printed = measured.find((row) => row.servingSize?.toLowerCase() === "pint") ?? measured[0];
    // The menu kept its first displayable item on an exact tie. That item owns any ratings.
    const original = group.find((row) => venueDisplayMenuUpdates([row]).length > 0);
    const kept = original ?? printed ?? inferred;
    kept.publisher ??= group.find((row) => row.publisher)?.publisher ?? null;
    if (!original && kept.publisher) {
      const named = group.find((row) => venueDisplayMenuUpdates([{ ...row, publisher: kept.publisher }]).length > 0);
      if (named) kept.drinkLabel = named.drinkLabel;
    }
    if (!printed) {
      kept.servingSize = inferred.servingSize;
      kept.assumedPint = true;
    } else if (!stated.has(kept)) {
      if (kept.pintRatingSize === undefined && printed.servingSize?.toLowerCase() !== kept.servingSize?.toLowerCase()) {
        kept.pintRatingSize = kept.servingSize ?? null;
      }
      kept.servingSize = printed.servingSize;
      delete kept.assumedPint;
    }
    const [display] = venueDisplayMenuUpdates([kept]);
    const firstId = display && drinkFromPriceUpdate(display).id;
    for (const row of group) {
      if (row === kept) continue;
      // A different printed measure has its own identity on the menu.
      const merged = row === printed && !stated.has(kept);
      if (stated.has(row) && !merged) continue;
      redundant.add(row);
      const [update] = venueDisplayMenuUpdates([row]);
      if (!update) continue;
      const { id, name, servingSize } = drinkFromPriceUpdate(update);
      if (id === firstId || kept.pintRatingCopies?.some((ref) => ref.id === id)) continue;
      (kept.pintRatingCopies ??= []).push({ id, name: servingSize ? `${name} (${servingSize})` : name });
    }
  }
  return redundant;
}

// These five draught names replaced the old entries in the same Dublin menu.
// Keep only their rating references. A bottle or an ambiguous replacement has no match.
const previousDohenyPints = new Map([
  ["beer:Rockshore Lager", "Rockshore"],
  ["beer:Moretti", "Birra Moretti"],
  ["beer:Neck Oil", "Beavertown Neck Oil"],
  ["other:Bulmers Cider", "Bulmers"],
  ["other:Orchard Thieves Cider", "Orchard Thieves"],
]);

// The same operator replaced two dated readings and corrected two names on
// the October menu. An unspecified Old Fashioned is not a named recipe.
const fitzgeraldRatings = new Map<string, readonly [string, string, number]>([
  ["cocktail:APEROL SPRITZ", ["Aperol Spritz", "glass", 15]],
  ["whisky:GREEN SPOT", ["Green Spot", "35.5ml", 12.2]],
  ["gin:HENDRICKS", ["Hendrick's Gin", "35.5ml", 9.2]],
  ["whisky:POWERS GOLD LABEL", ["Powers", "35.5ml", 7]],
]);

function keepFitzgeraldRating(row: UkPriceBundleRow) {
  if (row.venueId !== "venue-ie-n4710373867" || row.lane !== "site-harvest" || row.publisher !== "imperialhotelcork.com" ||
      row.sourceUrl !== "https://www.imperialhotelcork.com/wp-content/uploads/pdf/Fitzgeralds-Bar-Drinks-Menu-October-2026.pdf" ||
      row.observedAt !== "2026-12-29" || row.servingSize || row.priceColumn !== undefined || row.menuOnly) return;
  const previous = fitzgeraldRatings.get(`${row.category}:${row.drinkLabel}`);
  if (!previous || previous[2] !== row.priceGbp) return;
  const [name, servingSize] = previous;
  const id = reviewedDrinkItemId({ venueKey: row.venueId, drinkName: name, category: row.category, servingSize });
  row.pintRatingCopies = [{ id, name }];
}

// The newer Urban Brewing list names these drinks without the previous generic
// glass or bottle labels. Keep old scores readable only for the same product.
const urbanCocktails = new Set(["Margarita", "Mojito", "Negroni", "Pornstar Martini"]);

function keepUrbanRating(row: UkPriceBundleRow) {
  if (row.venueId !== "venue-ie-n5073432440" || row.lane !== "site-harvest" || row.publisher !== "urbanbrewing.ie" ||
      row.observedAt !== "2026-12-29" || row.servingSize || row.priceColumn !== undefined || !row.drinkLabel) return;
  const cocktail = row.category === "cocktail" && urbanCocktails.has(row.drinkLabel) &&
    row.sourceUrl === "https://www.urbanbrewing.ie/tastings-cocktails";
  const cola = row.category === "soft-drink" && row.drinkLabel === "Coca Cola" &&
    row.sourceUrl === "https://www.urbanbrewing.ie/non-alcoholic-drinks";
  if (!cocktail && !cola) return;
  const name = cola ? "Coca-Cola" : row.drinkLabel;
  const id = reviewedDrinkItemId({
    venueKey: row.venueId, drinkName: name, category: row.category, servingSize: cola ? "bottle/glass" : "glass",
  });
  row.pintRatingCopies = [{ id, name }];
}

// Two passes over the Clifden menu put the serving in different fields.
// The retired IDs below stay readable only on the same recorded serving.
const clifdenRatings = new Map<string, readonly [price: number, id: string, name: string]>([
  ["alcohol-free:pint:Guinness 0.0", [6.5, "drink-1pi8adb", "Guinness 0.0(Pint)"]],
  ["alcohol-free:half-pint:Guinness 0.0", [4.4, "drink-17wdxnm", "Guinness 0.0(Glass)"]],
  ["alcohol-free:bottle:Heineken 0.0", [6, "drink-1m9bqtf", "Heineken 0.0(Bottle)"]],
  ["alcohol-free:bottle:Peroni 0.0", [6.4, "drink-1gwn33d", "Peroni 0.0(Bottle)"]],
  ["beer:half-pint:Asahi", [4.9, "drink-item-c343829e99fcc47e", "Asahi(Glass)"]],
  ["beer:half-pint:Carlsberg", [4.5, "drink-item-4906f12b180ec30b", "Carlsberg(Glass)"]],
  ["beer:half-pint:Galway Hooker", [4.7, "drink-item-6e71d04f08f84faf", "Galway Hooker(Glass)"]],
  ["beer:half-pint:Guinness", [4.5, "drink-item-2478e4841be701e4", "Guinness(Glass)"]],
  ["beer:half-pint:Peroni", [5, "drink-item-9867dbd16170ed31", "Peroni(Glass)"]],
  ["beer:half-pint:Smithwick's", [4.5, "drink-item-2c6ecdd6a1a2e3b6", "Smithwicks(Glass)"]],
  ["beer:bottle:Birra Moretti", [6.4, "drink-item-c20dc3ea4d7a93ca", "Moretti"]],
  ["beer:pint:Asahi(Pint)", [8.2, "drink-item-26a60c9b2a798efb", "Asahi"]],
  ["beer:pint:Carlsberg(Pint)", [6.6, "drink-item-b6be2776e683f5d6", "Carlsberg"]],
  ["beer:pint:Galway Hooker(Pint)", [7.5, "drink-item-3e0c0a629a5342c2", "Galway Hooker"]],
  ["beer:pint:Guinness(Pint)", [6.5, "drink-item-460d14318ec41911", "Guinness"]],
  ["beer:pint:Peroni(Pint)", [7.9, "drink-item-8e4ad264ee43fdc4", "Peroni"]],
  ["beer:pint:Smithwicks(Pint)", [6.5, "drink-item-efedbc0c848a3e6c", "Smithwick's"]],
]);

function keepEarlierIrishRatings(row: UkPriceBundleRow) {
  if (row.lane !== "site-harvest" || row.standing !== "listed" || row.priceColumn !== undefined || row.assumedPint) return;
  if (row.venueId === "venue-ie-n10601110758" && row.publisher === "cafeenseine.ie" &&
      row.sourceUrl === "https://www.cafeenseine.ie/menus/" && row.observedAt === "2026-12-25T14:35:20.207Z" &&
      row.category === "cocktail" && row.drinkLabel === "Biscoff & Barrell" && row.priceGbp === 15 &&
      row.menuOnly && row.servingSize === "Not stated") {
    // Lunch and dinner list this dessert cocktail with different spellings.
    row.pintRatingCopies = [
      { id: "drink-da3xrn", name: "Biscoff & Barrell" },
      { id: "drink-tajy34", name: "Biscoff and Barrell" },
    ];
    return;
  }
  const prior = clifdenOriginal(row);
  if (prior) row.pintRatingCopies = [{ id: prior[1], name: prior[2] }];
}

function clifdenOriginal(row: UkPriceBundleRow) {
  if (row.venueId !== "venue-ie-n1809978651" || row.publisher !== "guysbarclifden.com" ||
      row.lane !== "site-harvest" || row.standing !== "listed" || row.priceColumn !== undefined || row.assumedPint ||
      row.sourceUrl !== "https://guysbarclifden.com/drinks-menu" || row.menuOnly) return;
  const date = row.category === "beer" && row.servingSize === "pint" ? "2026-12-25T14:49:09.096Z" : "2026-12-25";
  if (row.observedAt !== date) return;
  const prior = clifdenRatings.get(`${row.category}:${row.servingSize}:${row.drinkLabel}`);
  return prior && prior[0] === row.priceGbp ? prior : undefined;
}

// A separate report may use the plain name from the second copy of the same pint.
export function earlierIrishPintLabel(row: UkPriceBundleRow) {
  if (row.category === "beer" && row.servingSize === "pint") return clifdenOriginal(row)?.[2];
}

/** Resolve matching servings for a single printed item. Keep the original receipts on disk. */
export function irishPricesByVenue(entries: Iterable<unknown>): Map<string, UkPriceBundleRow[]> {
  const byVenue = new Map<string, UkPriceBundleRow[]>();
  const copies = new Map<string, UkPriceBundleRow[]>();
  const stated = new Set<UkPriceBundleRow>();
  for (const entry of entries) {
    const row = iePriceRow(entry);
    if (!row) continue;
    const rows = byVenue.get(row.venueId) ?? [];
    rows.push(row);
    byVenue.set(row.venueId, rows);
    keepUrbanRating(row);
    keepFitzgeraldRating(row);
    keepEarlierIrishRatings(row);
    if (!row.drinkLabel || row.drinkLabel.length > UK_PRICE_BUNDLE_DRINK_LABEL_MAX ||
        !isPrintedPintSize(row.servingSize)) continue;
    if (row.venueId === "venue-ie-r14462907" && row.lane === "site-harvest" &&
        row.sourceUrl === "https://dohenyandnesbitts.ie/wp-content/uploads/Doheny-Nesbitt-A5-Drinks-Booklet-July-2026-Yellow-Pages.pdf") {
      const name = previousDohenyPints.get(`${row.category}:${row.drinkLabel}`);
      if (name) {
        const id = reviewedDrinkItemId({ venueKey: row.venueId, drinkName: name, category: row.category, servingSize: "pint" });
        row.pintRatingCopies = [{ id, name }];
      }
    }
    const source = entry as Record<string, unknown>;
    if (!row.assumedPint && statesPint(source)) stated.add(row);
    const key = JSON.stringify([
      row.venueId, row.sourceUrl, row.observedAt, source.sourceOutlet, source.sourcePage, source.sourceSection,
      row.category, row.drinkLabel.toLowerCase().replace(/\p{Zs}+/gu, " "), row.priceGbp, row.menuOnly,
    ]);
    const group = copies.get(key) ?? [];
    group.push(row);
    copies.set(key, group);
  }

  const redundant = redundantPintCopies(copies.values(), stated);
  if (redundant.size) {
    for (const [id, rows] of byVenue) byVenue.set(id, rows.filter((row) => !redundant.has(row)));
  }
  return byVenue;
}

/** Put prices for unlabelled columns in print order, without reordering other drinks. */
function orderedColumns(rows: UkPriceBundleRow[]) {
  const slots = new Map<string, number[]>();
  rows.forEach((row, index) => {
    if (row.priceColumn === undefined || !row.venueId.startsWith("venue-ie-")) return;
    const key = JSON.stringify([row.venueId, row.sourceUrl, row.observedAt, row.category, row.drinkLabel]);
    const indices = slots.get(key) ?? [];
    indices.push(index);
    slots.set(key, indices);
  });
  for (const indices of slots.values()) {
    const items = indices.map((i) => rows[i]!).sort((a, b) => a.priceColumn! - b.priceColumn!);
    indices.forEach((i, j) => { rows[i] = items[j]!; });
  }
  return rows;
}

/** Keep each receipt in the source bundle. Show one price per named Irish beer or cider pint. */
export function currentIrishMenuRows(rows: readonly UkPriceBundleRow[], now = Date.now()): readonly UkPriceBundleRow[] {
  return selectIrishMenuRows(rows, now).selected;
}

function coorsProduct(label: string) {
  if (beerForPrice(printedIrishPintName(label))?.id === "coors") return "regular";
  return beerForPrice(irishPintName(label))?.id === "coors" ? "light" : undefined;
}

// Once a pub lists both beers together, its older receipts must also use distinct keys.
function venuesWithBothCoorsPints(rows: readonly UkPriceBundleRow[]) {
  const menus = new Map<string, string>();
  const venues = new Set<string>();
  for (const row of rows) {
    if (row.lane !== "site-harvest" || row.standing !== "listed" || row.category !== "beer" || !row.drinkLabel) continue;
    const name = coorsProduct(row.drinkLabel);
    if (!name || !isListedMenuRow(row) || !listedBeerPintRow(row)) continue;
    const menu = JSON.stringify([row.venueId, row.sourceUrl, row.observedAt]);
    if (menus.has(menu) && menus.get(menu) !== name) venues.add(row.venueId);
    menus.set(menu, name);
  }
  return venues;
}

function irishMenuPintKey(row: UkPriceBundleRow) {
  const label = row.drinkLabel?.trim();
  if (!label) return;
  if (row.category === "other" && row.venueId.startsWith("venue-ie-") && !row.menuOnly &&
      row.priceColumn === undefined && isPrintedPintSize(row.servingSize) && isCiderLabel(label)) {
    // Cider can have both a pub receipt and a GetPint report. Keep variants
    // distinct and never enter the beer comparison or map selection.
    return "cider\0" + label.toLowerCase();
  }
  if (!listedBeerPintRow(row)) return;
  return irishBeerPintKey({ ...row, drinkLabel: comparisonBeerName(irishPintName(label)) });
}

/** Keep other rating identities with the pint that replaced their price. */
export function selectIrishMenuRows(rows: readonly UkPriceBundleRow[], now: number) {
  const earlier = new Map<UkPriceBundleRow, UkPriceBundleRow[]>();
  if (rows.length < 2 || !rows.some((row) => row.venueId?.startsWith("venue-ie-"))) return { selected: rows, earlier };
  const distinctCoors = venuesWithBothCoorsPints(rows);
  const positions = new Map<string, number>();
  const current: UkPriceBundleRow[] = [];
  function prefers(candidate: UkPriceBundleRow, held: UkPriceBundleRow): boolean {
    // An isolated menu-only price can be shown, but cannot displace the pint on the map.
    const eligible = isBeerPintBundleRow(candidate);
    if (eligible !== isBeerPintBundleRow(held)) return eligible;
    // An uncredited or invalid item cannot replace a price the menu can show.
    const visible = (row: UkPriceBundleRow) => venueDisplayMenuUpdates([row], now).length > 0;
    const show = visible(candidate);
    if (show !== visible(held)) return show;
    // GetPint reports fill gaps in a pub's own menu.
    if (candidate.lane !== held.lane && [candidate.lane, held.lane].includes("listing-site")) {
      return held.lane === "listing-site";
    }
    return priceObservationSupersedes(candidate, held, now);
  }
  for (const row of rows) {
    const drink = irishMenuPintKey(row);
    if (!drink || row.standing !== "listed" || !isListedMenuRow(row)) {
      current.push(row);
      continue;
    }
    const separateLight = distinctCoors.has(row.venueId) && coorsProduct(row.drinkLabel ?? "") === "light";
    const key = row.venueId + "\0" + drink + (separateLight ? "\0light" : "");
    const index = positions.get(key);
    if (index === undefined) {
      positions.set(key, current.length);
      current.push(row);
    } else {
      const held = current[index]!;
      const replace = prefers(row, held);
      const winner = replace ? row : held;
      const aliases = earlier.get(held) ?? [];
      aliases.push(replace ? held : row);
      if (replace) earlier.delete(held);
      earlier.set(winner, aliases);
      current[index] = winner;
    }
  }
  const selected = current.some((row) => row.priceColumn !== undefined) ? orderedColumns(current) : current;
  return { selected, earlier };
}
