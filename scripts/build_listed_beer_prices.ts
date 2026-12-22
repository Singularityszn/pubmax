import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { readBeerPints } from "@/lib/listedBeerPrices.server";
import { LISTED_BEER_PRICES_FILE } from "@/lib/listedBeerPricesFile.mjs";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";

async function main() {
  const pubs = await readBeerPints(await loadPintPriceLandingVenuesOrThrow());
  if (pubs.length === 0) throw new Error("No listed beer prices were found");
  await mkdir(dirname(LISTED_BEER_PRICES_FILE), { recursive: true });
  await writeFile(LISTED_BEER_PRICES_FILE, JSON.stringify(pubs));
}

void main();
