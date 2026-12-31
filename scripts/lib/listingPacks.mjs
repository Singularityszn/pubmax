import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { CHEAPEST_PINT_PUBLISHER } from "../../lib/areaEstimateSamples.mjs";
import { CHEAPEST_PINT_SOURCE_ID } from "@/lib/harvest/cheapestPint";
import { BRANCH_LISTINGS, branchMenuRows, guestAleRows } from "@/lib/harvest/branchMenuListings";
import { DIRECTORY_LISTINGS, directoryPriceRows } from "@/lib/harvest/directoryListings";
import { PINT_PAGES, pintPageListings } from "@/lib/harvest/pintPageListings";
import { GUINNDEX_PUBLISHER, GUINNDEX_SOURCE_ID, guinndexFacts } from "@/lib/harvest/guinndex";
import { pubWatchListingRows } from "./pubWatchListing.mjs";
import { listingPackRows } from "@/lib/harvest/listingPackRows";
import { PUBWATCH_PACKS, PUBWATCH_PUBLISHER, PUBWATCH_SOURCE_ID } from "@/lib/harvest/pubwatch";

const ROOT = process.cwd();
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const GUINNDEX_ROWS = path.join(ROOT, "data/uk_prices/guinndex.json");
/** Each third party's price pack and the registry row that permits it. */
export const LISTING_PACKS = [
  { file: path.join(ROOT, "data/uk_prices/pint_pages.json"), listing: PINT_PAGES },
  ...BRANCH_LISTINGS.map(({ file, ...listing }) => ({
    file: path.join(ROOT, "data/uk_prices", file), listing, branchMenu: true,
  })),
  ...DIRECTORY_LISTINGS.map(({ file, ...listing }) => ({
    file: path.join(ROOT, "data/uk_prices", file), listing, directory: true,
  })),
  { file: GUINNDEX_ROWS, supplement: "guinndex_gaps.json", listing: { sourceId: GUINNDEX_SOURCE_ID, publisher: GUINNDEX_PUBLISHER } },
  ...Object.entries(PUBWATCH_PACKS).map(([region, { file }]) => ({
    file: path.join(ROOT, file),
    supplement: path.basename(file, ".json") + "_gaps.json",
    listing: { sourceId: PUBWATCH_SOURCE_ID, publisher: PUBWATCH_PUBLISHER, region },
  })),
  { file: path.join(ROOT, "data/uk_prices/pubexchange.json"), supplement: "pubexchange_gaps.json", listing: { sourceId: "pubexchange-uk", publisher: "The Pub Exchange" } },
  {
    file: path.join(ROOT, "data/uk_prices/cheapestpint.json"),
    supplement: "cheapestpint_gaps.json",
    listing: { sourceId: CHEAPEST_PINT_SOURCE_ID, publisher: CHEAPEST_PINT_PUBLISHER },
  },
];

export function readListingPacks() {
  const revisits = path.join(ROOT, "data/uk_prices/pubwatch_revisits.json");
  const watchPages = existsSync(revisits) ? read(revisits) : null;
  return LISTING_PACKS.filter(({ file }) => existsSync(file)).map(({ file, listing, supplement, directory, branchMenu }) => {
    const pack = read(file);
    if (listing.sourceId === GUINNDEX_SOURCE_ID) {
      const pages = path.join(ROOT, "data/uk_prices/guinndex_revisits.json");
      if (existsSync(pages)) pack.rows = guinndexFacts(pack, read(pages)).map(({ fact }) => fact);
    }
    if (listing === PINT_PAGES) return { listing, rows: pintPageListings(pack) };
    if (branchMenu) {
      const rows = branchMenuRows(pack, listing.sourceId);
      if (listing.sourceId === "pintchecker-uk") {
        const rates = read(path.join(ROOT, "data/pintchecker_guest_rates.json"));
        const directory = read(path.join(ROOT, "public/data/wetherspoons/pubs.json"));
        rows.push(...guestAleRows(pack, rates, directory.pubs));
      }
      return { listing, rows };
    }
    if (directory) return { listing, rows: directoryPriceRows(pack, listing.sourceId) };
    const gapFile = supplement && path.join(ROOT, "data/uk_prices", supplement);
    const rows = gapFile && existsSync(gapFile) && pack.sourceId === listing.sourceId
      ? listingPackRows(pack, read(gapFile))
      : Array.isArray(pack.rows) ? pack.rows : [];
    if (listing.sourceId === PUBWATCH_SOURCE_ID) {
      return { listing, rows: pubWatchListingRows(pack, rows, watchPages, listing.region) };
    }
    return { listing, rows };
  });
}
