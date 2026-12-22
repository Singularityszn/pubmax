import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { BEERS } from "@/lib/beers";
import { listedBeerPrices } from "@/lib/listedBeerPrices.server";
import { LISTED_BEER_PRICES_FILE } from "@/lib/listedBeerPricesFile.mjs";

async function main() {
  const prices = Object.fromEntries(await Promise.all(
    BEERS.map(async ({ id }) => [id, await listedBeerPrices(id)] as const),
  ));
  if (!prices.guinness?.length) throw new Error("No listed Guinness prices were found");
  await mkdir(dirname(LISTED_BEER_PRICES_FILE), { recursive: true });
  await writeFile(LISTED_BEER_PRICES_FILE, JSON.stringify(prices));
}

void main();
