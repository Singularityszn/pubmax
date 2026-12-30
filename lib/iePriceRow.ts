import { UK_PRICE_BUNDLE_DRINK_LABEL_MAX } from "@/lib/bundleDrinkFields";
import { needsIrishPriceReview } from "@/lib/irishPriceReview.mjs";
import { isPrintedPintSize } from "@/lib/priceRowEligibility.mjs";
import { isListedMenuRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { isBeerPintBundleRow, isCiderLabel, listedBeerPintRow } from "@/lib/beerPintServing";
import { isComparablePintServing, isPintServingField } from "@/lib/comparablePint.mjs";
import { drinkFromPriceUpdate, previousServingMatches } from "@/lib/drinkPriceUpdates";
import { irishBeerPintKey, irishPintName } from "@/lib/newestBeerPrice";
import { NA_BRANDS, ZERO_LABEL_BRAND } from "@/lib/nonAlcoholicDrinks";
import { beerForPrice, comparisonBeerName } from "@/lib/beers";
import { priceObservationSupersedes } from "@/lib/priceObservationDate";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

function absentSize(value: string) {
  return !value || /^(unknown|size not stated|not (?:stated|specified))$/i.test(value) ||
    (isPintServingField(value) && !isPrintedPintSize(value));
}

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
    /^(?:cronins|erdinger|moretti|stella artois|estrella galicia|peroni nastro azzurro)$/.test(product) ||
    /\b(?:beer|lager|stout|ale|porter|pilsner|ipa)\b/.test(product);
}

function explicitlyUnmeasured(row: Record<string, unknown>, size: string, original: string) {
  // Older imports used "unknown" for unresolved columns too. A source or a stated absence can resolve them.
  return row.originalServing === null || (typeof row.originalServing === "string" && absentSize(original)) ||
    (size.length > 0 && size.toLowerCase() !== "unknown" && absentSize(size)) ||
    (isPintServingField(row.package) && !isPrintedPintSize(row.package) && !isPrintedPintSize(size));
}

// A volume and a vessel can be printed in different columns. Retain both
// when they refer to the same item. Never join two different measurements.
function itemMeasure(original: string, pack: string, size: string) {
  const metric = /^\d+(?:[.,]\d+)?\s*(?:ml|cl|l|millilitres?|centilitres?|litres?)$/i;
  const vessel = /^(?:glass|bottle|can|tin|shot|cup|pot|snipe)$/i;
  const parts = [original, pack, size].filter((s) => !absentSize(s));
  const quantity = (s: string) => metric.test(s) || isPrintedPintSize(s);
  const amount = parts.find(quantity);
  const container = parts.find((s) => vessel.test(s));
  if (!amount || !container || !parts.every((s) => container.toLowerCase() === s.toLowerCase() ||
      (quantity(s) && previousServingMatches(amount, s) && previousServingMatches(s, amount)))) return;
  return `${amount} (${container})`;
}

/** Resolve the visible unit independently from the unit a rating was recorded against. */
function irishServing(row: Record<string, unknown>) {
  const size = typeof row.servingSize === "string" ? row.servingSize.trim() : "";
  const previous = row.category === "beer" && (!size || size.toLowerCase() === "unknown") ? "Size not stated" : size;
  const original = typeof row.originalServing === "string" ? row.originalServing.trim() : "";
  const flagged = row.assumedPint === true || row.sizeBasis === "user-default-pint";
  const missing = explicitlyUnmeasured(row, size, original);
  const pack = typeof row.package === "string" ? row.package.trim() : "";
  // An inferred pint is not a volume printed on a bottle or can.
  const replacesPint = missing || flagged || /^glass$/i.test(original) || (/\d/.test(original) && !isPrintedPintSize(original));
  const measured = itemMeasure(original, pack, replacesPint && isPrintedPintSize(size) ? "" : size);
  if (measured) return ratedServing(measured, previous);
  // A menu-only restriction can be the only evidence that a measure was left open.
  if (row.menuOnly === true && absentSize(original) && absentSize(pack) && absentSize(size)) {
    return ratedServing("Not stated", previous);
  }
  if (!pintProduct(row)) return otherIrishServing(original, pack, size, previous);
  return beerServing(row, { original, pack, size, previous, missing, flagged });
}

function otherIrishServing(original: string, pack: string, size: string, previous: string) {
  // Spirits, wines and soft drinks have no pint default. Keep their
  // recorded quantities without changing the spelling of a legacy label.
  for (const unit of [original, pack]) {
    if (absentSize(unit)) continue;
    if (absentSize(size) || (/\d/.test(unit) && !/\d/.test(size))) return ratedServing(unit, previous);
    if (/\d/.test(unit) && previousServingMatches(size, unit) && !previousServingMatches(unit, size)) {
      return ratedServing(unit, previous);
    }
  }
  return { servingSize: previous };
}

function beerServing(row: Record<string, unknown>, units: {
  original: string; pack: string; size: string; previous: string; missing: boolean; flagged: boolean;
}) {
  const { original, pack, size, previous, missing, flagged } = units;
  const container = packagedServing(row);
  const unit = !absentSize(original) ? original : size;
  // Resolve the item itself before consulting a heading. Prefer “330 ml bottle”
  // over “Bottle” or a matching “33cl”, without discarding a different printed size.
  if (container && /\d/.test(container) && previousServingMatches(unit, container)) {
    return ratedServing(container, previous);
  }
  if (!absentSize(original) && !isPrintedPintSize(original)) {
    // A bare printed volume can confirm a more specific stored vessel.
    if (previousServingMatches(original, size) && !previousServingMatches(size, original)) {
      return { servingSize: previous };
    }
    return ratedServing(original, previous);
  }
  if (!isPrintedPintSize(size) && !absentSize(size)) return { servingSize: previous };
  const stated = isPrintedPintSize(original) ? original : isPrintedPintSize(pack) ? pack :
    !missing && !flagged && isPrintedPintSize(size) ? size : "";
  if (container && container !== "mixed") {
    // An exact package description wins over a generic pint column.
    const generic = /^(?:bottles?|bottled|btls?|cans?|canned|tins?|bottle or can)$/i.test(container);
    return ratedServing(stated && generic ? `${stated} (${container})` : container, previous);
  }
  if (stated) return ratedServing(stated, previous);
  if (!container && typeof row.sourceSection === "string" && /\bglass(?:es)?\b/i.test(row.sourceSection)) {
    const mixed = /\bpints?\b/i.test(row.sourceSection);
    return ratedServing(mixed ? "Size not stated" : "Glass", previous);
  }
  if (container === "mixed" || (!flagged && original.toLowerCase() === "unknown")) {
    return ratedServing("Size not stated", previous);
  }
  if (!missing && !flagged) return { servingSize: previous };
  if (!isComparablePintServing({ cheapestPint: row.drinkLabel })) return ratedServing("Size not stated", previous);
  return { ...ratedServing("Pint", previous), assumedPint: true as const };
}

function ratedServing(servingSize: string, previous: string) {
  return servingSize.toLowerCase() === previous.toLowerCase() || (previous && !previousServingMatches(previous, servingSize))
    ? { servingSize }
    : { servingSize, pintRatingSize: previous || null };
}

function packagedServing(row: Record<string, unknown>) {
  const section = typeof row.sourceSection === "string" ? row.sourceSection : "";
  const item = typeof row.package === "string" ? row.package.trim() : "";
  const container = (text: string) => {
    const bottle = /\b(?:bottles?|bottled|btls?|long[\s\p{Pd}]*necks?|stubby|stubbies|splits?)\b/iu.test(text);
    const can = /\b(?:cans?|canned|tins?)\b/i.test(text);
    if ((bottle && can) || /\b(?:packaged|multipacks?)\b/i.test(text)) return "bottle or can";
    return bottle ? "bottle" : can ? "can" : null;
  };
  const draught = /\b(?:draughts?|drafts?|taps?|casks?|kegs?)\b/i;
  const own = container(item);
  const group = container(section);
  if (own && !draught.test(item)) return item;
  // Keep specific containers, such as Long Neck, ahead of generic headings.
  if (!own && !absentSize(item) && !isPrintedPintSize(item)) return item;
  // A pint is a volume. It cannot turn a bottled section into tap beer.
  if (group && !draught.test(section)) return group;
  if (own) return "mixed";
  if (!group || (isPintServingField(item) && !isPrintedPintSize(item))) return null;
  // In a mixed section, use the item's printed dispense method. A null
  // original means the source had no such evidence, even if the stored
  // serving has a generic tap descriptor or a default pint.
  const printed = row.originalServing === undefined ? row.servingSize : row.originalServing;
  if (isPintServingField(printed) && !isPrintedPintSize(printed)) return null;
  return "mixed";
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
  const { servingSize, ...evidence } = column !== undefined
    ? { servingSize: "unknown", priceColumn: column }
    : irishServing(row);
  return {
    venueId: row.venueId,
    name: typeof row.name === "string" ? row.name : null,
    category: row.category === "cider" ? "other" : row.category,
    priceGbp: price,
    lane: row.sourceType === "getpint" ? "listing-site" : "site-harvest",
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
    if (!row.drinkLabel || row.drinkLabel.length > UK_PRICE_BUNDLE_DRINK_LABEL_MAX ||
        !isPrintedPintSize(row.servingSize)) continue;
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

/** Keep each receipt in the source bundle. Show a single comparable reading for each named Irish beer. */
export function currentIrishMenuRows(rows: readonly UkPriceBundleRow[], now = Date.now()): readonly UkPriceBundleRow[] {
  return selectIrishMenuRows(rows, now).selected;
}

/** Keep other rating identities with the pint that replaced their price. */
export function selectIrishMenuRows(rows: readonly UkPriceBundleRow[], now: number) {
  const earlier = new Map<UkPriceBundleRow, UkPriceBundleRow[]>();
  if (rows.length < 2 || !rows.some((row) => row.venueId?.startsWith("venue-ie-"))) return { selected: rows, earlier };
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
    const drink = row.drinkLabel && irishBeerPintKey({ ...row, drinkLabel: comparisonBeerName(irishPintName(row.drinkLabel)) });
    if (!drink || row.standing !== "listed" || !isListedMenuRow(row) || !listedBeerPintRow(row)) {
      current.push(row);
      continue;
    }
    // A search alias cannot combine two draught options printed on the same menu.
    const separateLight = row.lane === "site-harvest" && /^coors\s+light$/i.test(row.drinkLabel?.trim() ?? "") &&
      rows.some((other) => other.venueId === row.venueId && other.lane === row.lane && other.sourceUrl === row.sourceUrl &&
        other.observedAt === row.observedAt && other.drinkLabel?.trim().toLowerCase() === "coors" &&
        isListedMenuRow(other) && listedBeerPintRow(other));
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
