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
  printedPortion?: string;
  printedVolume?: string;
  printedAbv?: string;
  additional?: boolean;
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
  branches: Outlet[];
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

/** Each publisher uses the same operator reference. The index has no branch links. */
export function branchMenuRows(pack: BranchMenuPack, sourceId: string, curatedOnly = false): BranchPrice[] {
  const { index, checker, readAt } = checkSource(pack, sourceId);
  // Index snapshots are simultaneous. The full menus date each outlet independently.
  const latest = index ? pack.branches.reduce((time, branch) => Math.max(time, Date.parse(branch.observedAt)), 0) : 0;
  const venues = new Set<string>();
  const refs = new Set<number>();
  const rows: BranchPrice[] = [];
  for (const branch of pack.branches) {
    const { venueRef, venueId, venueName, observedAt, prices } = branch;
    checkOutlet(branch, refs, venues, readAt, checker);
    if (curatedOnly && venueId.startsWith("venue-uk-")) continue;
    const path = checker ? "/venue/" + venueRef : "?venue=" + venueRef;
    const sourceUrl = openDataSourceUrl(sourceId, index ? "/" : path).href;
    requireFact(Array.isArray(prices) && prices.length > 0 && prices.length % 2 === 0, "incomplete menu");
    const seen = new Set<number>();
    for (let i = 0; i < prices.length; i += 2) {
      const product = prices[i]!;
      const pence = prices[i + 1]!;
      const item = pack.products[product];
      requireFact(Number.isSafeInteger(product) && !seen.has(product) && item && item.drinkLabel?.trim() &&
        item.servingSize?.trim() && item.category?.trim() && Number.isSafeInteger(pence) && pence > 0,
        "price at branch " + venueRef);
      seen.add(product);
      rows.push({
        venueId, venueName, observedAt, sourceUrl, priceGbp: pence / 100,
        ...(checker && item.additional ? { additional: true } : {}),
        ...(index && Date.parse(observedAt) < latest ? { previousSnapshot: true } : {}),
        drinkLabel: item.drinkLabel, servingSize: item.servingSize, category: item.category,
      });
    }
  }
  return rows;
}
