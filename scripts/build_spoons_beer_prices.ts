import { mkdir, writeFile } from "node:fs/promises";

import { buildSpoonsBeerPrices } from "@/lib/spoonsBeerPricesBuild.server";

async function main() {
  const pubs = await buildSpoonsBeerPrices();
  if (pubs.length === 0) throw new Error("No Wetherspoons pint prices were found");
  await mkdir("data/generated", { recursive: true });
  await writeFile("data/generated/spoons_beer_prices.json", JSON.stringify(pubs));
  console.log("Pint prices at %d Wetherspoons.", pubs.length);
}

void main();
