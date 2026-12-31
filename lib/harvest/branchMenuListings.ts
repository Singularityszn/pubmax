import { isValidObservedAt } from "@/lib/priceUpdateRowShape";
import { isPintcheckerReceipt, isPintcheckerServing } from "@/lib/harvest/pintchecker";
import { harvestSource, openDataSourceUrl } from "@/lib/harvest/sourcePolicy";

export const BRANCH_LISTINGS = [
  { sourceId: "spooners-uk", publisher: "Spooners", file: "spooners.json" },
  { sourceId: "pintchecker-uk", publisher: "Pintchecker", file: "pintchecker.json" },
  { sourceId: "guinness-index-uk", publisher: "Guinness Index", file: "guinness_index.json" },
] as const;

type Product = {
  drinkLabel: string;
  category: string;
  servingSize: string;
  printedItem?: string;
  printedPortion?: string;
  printedVolume?: string;
  printedAbv?: string;
  additional?: boolean;
};
type StandardPackage = {
  label: string;
  /** The complete serving line, excluding tasting notes. */
  description: string;
  /** Reviewed operator branch reference to the matching Standard price in pence. */
  prices: Record<number, number>;
};
type Outlet = {
  venueId: string;
  venueRef: number;
  venueName: string;
  publisherName: string;
  postcode: string;
  observedAt: string;
  checkedAt?: string;
  printedDate?: string;
  pageSha256?: string;
  /** Alternating product index and price in pence. */
  prices: number[];
};

export type BranchMenuPack = {
  sourceId: string;
  source: string;
  currency: string;
  readAt: string;
  sourceUrl: string;
  sourceSha256: string;
  products: Product[];
  /** Spooners catalogue evidence for a single product, keyed by this pack's product index. */
  standardPackages?: Record<number, StandardPackage>;
  branches: Outlet[];
  /** Later Pintchecker receipts for individual additions or price changes. */
  revisits?: Outlet[];
};

type BranchPrice = Product & {
  previousSnapshot?: true;
  venueId: string;
  venueName: string;
  observedAt: string;
  sourceUrl: string;
  priceGbp: number;
};

function requireFact(valid: unknown, message: string): asserts valid {
  if (!valid) throw new Error("Invalid UK branch price file: " + message);
}

function checkSource(pack: BranchMenuPack, sourceId: string) {
  const source = harvestSource(sourceId);
  const index = sourceId === "guinness-index-uk";
  const checker = sourceId === "pintchecker-uk";
  requireFact(index || checker || sourceId === "spooners-uk", "unexpected directory");
  requireFact(source?.access.allowed && source.kind === "price-listing" &&
    pack.sourceId === source.id && pack.source === source.label && pack.currency === "GBP", "publisher or currency");
  const receipt = openDataSourceUrl(sourceId, pack.sourceUrl);
  const path = checker ? "/sitemap.xml" : "/spooners/data.json";
  requireFact((index ? receipt.pathname.startsWith("/assets/index-") : receipt.pathname === path) &&
    /^[0-9a-f]{64}$/.test(pack.sourceSha256), "source receipt");
  const readAt = Date.parse(pack.readAt);
  requireFact(isValidObservedAt(pack.readAt, Date.now()) && Array.isArray(pack.products) &&
    Array.isArray(pack.branches), "snapshot");
  if (index) {
    const pint = pack.products[0];
    requireFact(pack.products.length === 1 && pint?.drinkLabel === "Guinness" &&
      pint.category === "beer" && pint.servingSize === "Pint", "Guinness Index product");
  }
  if (checker) requireFact(pack.products.every(isPintcheckerServing), "Pintchecker serving");
  return { index, checker, readAt };
}

function checkOutlet(
  branch: Outlet, refs: Set<number>, venues: Set<string>, readAt: number, checker: boolean,
) {
  const { venueRef, venueId, venueName, observedAt } = branch;
  requireFact(Number.isSafeInteger(venueRef) && venueRef > 0 && !refs.has(venueRef) &&
    venueId?.trim() && !venues.has(venueId) && venueName?.trim() && branch.publisherName?.trim() &&
    branch.postcode?.trim() && isValidObservedAt(observedAt, readAt), "branch " + venueRef);
  if (checker) requireFact(isPintcheckerReceipt(branch, readAt), "Pintchecker receipt " + venueRef);
  venues.add(venueId);
  refs.add(venueRef);
}

// The same-day case needs two printed times. A later download alone is insufficient.
function laterMenu(previous: Outlet, next: Outlet) {
  if (previous.observedAt !== next.observedAt) return next.observedAt > previous.observedAt;
  const clock = /, (\d\d:\d\d)$/;
  const from = clock.exec(previous.printedDate ?? "")?.[1];
  const to = clock.exec(next.printedDate ?? "")?.[1];
  return !!from && !!to && to > from;
}

function pintcheckerRevisits(pack: BranchMenuPack, checker: boolean, readAt: number) {
  const revisits = new Map<number, Outlet>();
  if (pack.revisits === undefined) return revisits;
  requireFact(checker && Array.isArray(pack.revisits), "unexpected revisits");
  const branches = new Map(pack.branches.map((branch) => [branch.venueRef, branch]));
  const venues = new Set<string>();
  const refs = new Set<number>();
  for (const entry of pack.revisits) {
    checkOutlet(entry, refs, venues, readAt, true);
    const previous = branches.get(entry.venueRef);
    requireFact(previous && previous.venueId === entry.venueId && previous.venueName === entry.venueName &&
      previous.publisherName === entry.publisherName && previous.postcode === entry.postcode &&
      previous.pageSha256 !== entry.pageSha256 && Date.parse(previous.checkedAt!) < Date.parse(entry.checkedAt!) &&
      laterMenu(previous, entry), "revisit at branch " + entry.venueRef);
    revisits.set(entry.venueRef, entry);
  }
  return revisits;
}

// A product index includes the printed portion and volume. Only that exact
// product can replace an older reading. Leave every other drink on its own date.
function readPrices(branch: Outlet, products: Product[], into: Map<number, { pence: number; observedAt: string }>) {
  const { prices, observedAt } = branch;
  requireFact(Array.isArray(prices) && prices.length > 0 && prices.length % 2 === 0, "incomplete menu");
  const seen = new Set<number>();
  for (let i = 0; i < prices.length; i += 2) {
    const product = prices[i]!;
    const pence = prices[i + 1]!;
    const item = products[product];
    requireFact(Number.isSafeInteger(product) && !seen.has(product) && item && item.drinkLabel?.trim() &&
      item.servingSize?.trim() && item.category?.trim() && Number.isSafeInteger(pence) && pence > 0,
      "price at branch " + branch.venueRef);
    seen.add(product);
    into.set(product, { pence, observedAt });
  }
}

// A Standard volume can be one ingredient. Only the whole package line
// with the same label, branch price and (on Pintchecker) strength and volume qualifies.
const wholePackage = /^(\d{1,2}(?:\.\d+)?)% ABV ([1-9]\d{1,3}ml) (can|bottle|ball), \d+(?:\.\d+)? units?$/;
const uncertainItem = /[+&/]|\b(?:with|and|mixers?|unknown|unidentified|house selection|\w*bomb)\b|\d\s*(?:[mc]l|[x×])/i;

function packageServing(item: Product, proof: StandardPackage, ref: number, pence: number, checker: boolean) {
  if (item.additional || item.printedPortion !== "Standard" || item.servingSize !== "Not stated" ||
      proof.prices?.[ref] !== pence || proof.label !== item.drinkLabel ||
      (item.printedItem ?? item.drinkLabel) !== proof.label || uncertainItem.test(proof.label)) return item.servingSize;
  const match = wholePackage.exec(proof.description);
  if (!match || match[2] === "568ml") return item.servingSize;
  const [, abv, volume, container] = match;
  if (checker && (volume !== item.printedVolume || Number(abv) !== Number(item.printedAbv?.slice(0, -1)))) {
    return item.servingSize;
  }
  return volume + " " + container;
}

/** Each publisher uses the same operator reference. The index has no branch links. */
export function branchMenuRows(pack: BranchMenuPack, sourceId: string, curatedOnly = false): BranchPrice[] {
  const { index, checker, readAt } = checkSource(pack, sourceId);
  const revisits = pintcheckerRevisits(pack, checker, readAt);
  // Index snapshots are simultaneous. The full menus date each outlet independently.
  const latest = index ? pack.branches.reduce((time, branch) => Math.max(time, Date.parse(branch.observedAt)), 0) : 0;
  const venues = new Set<string>();
  const refs = new Set<number>();
  const rows: BranchPrice[] = [];
  for (const branch of pack.branches) {
    const { venueRef, venueId, venueName } = branch;
    checkOutlet(branch, refs, venues, readAt, checker);
    if (curatedOnly && venueId.startsWith("venue-uk-")) continue;
    const path = checker ? "/venue/" + venueRef : "?venue=" + venueRef;
    const sourceUrl = openDataSourceUrl(sourceId, index ? "/" : path).href;
    const menu = new Map<number, { pence: number; observedAt: string }>();
    readPrices(branch, pack.products, menu);
    const revisit = revisits.get(venueRef);
    if (revisit) readPrices(revisit, pack.products, menu);
    for (const [product, { pence, observedAt }] of menu) {
      const item = pack.products[product]!;
      const proof = !index && pack.standardPackages?.[product];
      rows.push({
        venueId, venueName, observedAt, sourceUrl, priceGbp: pence / 100,
        ...(checker && item.additional ? { additional: true } : {}),
        ...(index && Date.parse(observedAt) < latest ? { previousSnapshot: true } : {}),
        drinkLabel: item.drinkLabel,
        servingSize: proof ? packageServing(item, proof, venueRef, pence, checker) : item.servingSize,
        category: item.category,
      });
    }
  }
  return rows;
}

type GuestRates = {
  publisher: string;
  source: string;
  currency: string;
  measurements: string[];
  products: string[][];
  branches: Record<string, {
    ref: number; observedAt: string; checkedAt: string; pageSha256: string; rates: number[][];
  }>;
};

type DirectoryPub = { jdwPubId: string; name: string; postcode: string; fullAddress: string; statuses: string[] };

// Each row of the rotating table has three printed amounts. Never derive a
// missing measure from another one or substitute the regular menu's amount.
export function guestAleRows(pack: BranchMenuPack, guests: GuestRates, pubs: DirectoryPub[]) {
  requireFact(pack.sourceId === "pintchecker-uk" && guests.publisher === pack.source && guests.currency === "GBP" &&
    JSON.stringify(guests.measurements) === '["Third pint","Half pint","Pint"]', "guest table");
  const receipts = new Map(pack.revisits?.map(branch => [branch.venueId, branch]));
  const directory = new Map(pubs.map(pub => [pub.jdwPubId, pub]));
  return Object.entries(guests.branches).flatMap(([venueId, guest]) => {
    const receipt = receipts.get(venueId);
    const pub = directory.get(String(guest.ref));
    const sourceUrl = openDataSourceUrl(pack.sourceId, "/venue/" + guest.ref).href;
    requireFact(receipt && receipt.venueRef === guest.ref && receipt.observedAt === guest.observedAt &&
      receipt.checkedAt === guest.checkedAt && receipt.pageSha256 === guest.pageSha256 &&
      sourceUrl === guests.source + guest.ref && pub && pub.postcode === receipt.postcode &&
      pub.name === receipt.publisherName.trim() && pub.fullAddress.includes(receipt.postcode) && pub.statuses.includes("Open"), "guest receipt " + venueId);
    const seen = new Set<string>();
    return guest.rates.flatMap(([index, ...amounts]) => {
      requireFact(index !== undefined && Number.isSafeInteger(index), "guest product " + venueId);
      const [drinkLabel, strength] = guests.products[index] ?? [];
      requireFact(drinkLabel && drinkLabel.includes(" - ") && !seen.has(drinkLabel) &&
        strength && /^\d{1,2}\.\d%$/.test(strength) && amounts.length === guests.measurements.length &&
        amounts.every(pence => Number.isSafeInteger(pence) && pence > 0), "guest serving " + venueId);
      // The saved tables increase by size, but the amounts need not be proportional.
      requireFact(amounts[0]! <= amounts[1]! && amounts[1]! <= amounts[2]!, "guest measure order " + venueId);
      seen.add(drinkLabel);
      return amounts.map((pence, position) => ({
        venueId, venueName: receipt.venueName, sourceUrl, observedAt: receipt.observedAt,
        category: "beer", drinkLabel, servingSize: guests.measurements[position], priceGbp: pence / 100,
        additional: true, guestAleVenueId: venueId, abv: Number(strength.slice(0, -1)),
      }));
    });
  });
}
