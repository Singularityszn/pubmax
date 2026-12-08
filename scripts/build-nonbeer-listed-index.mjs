import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { isNonAlcoholicDrink } from "../lib/nonAlcoholicDrinks.ts";
import { isEligibleLandingNonBeerRow } from "../lib/landingNonBeerEligibility.ts";
import { recentCheapestPintPrice } from "../lib/cheapestPintFreshness.ts";
import { authoritativeBundleRows, bundleRowSupersedes, parseUkPriceBundleRows } from "../lib/ukPriceBundle.ts";
import { LONDON_BOROUGH_TILES } from "../lib/landingPourData.ts";

const root = process.cwd();
const readJson = async (file) => JSON.parse(await readFile(resolve(root, file), "utf8"));
const [slim, rawBundle] = await Promise.all([
  readJson("public/data/venues_slim.json"),
  readJson("public/data/uk_prices/rows.json"),
]);
const boroughs = new Set(LONDON_BOROUGH_TILES.map(({ name }) => name.toLowerCase()));
const londonIds = new Set((slim.rows ?? []).filter((venue) => boroughs.has(String(venue.borough ?? "").toLowerCase())).map((venue) => venue.id));
const laneForCategory = { wine: "wine", cocktail: "cocktail", "alcohol-free": "af", coffee: "coffee" };
const recent = recentCheapestPintPrice(new Date().toISOString().slice(0, 10));
const rows = { wine: {}, cocktail: {}, af: {}, coffee: {} };
for (const item of authoritativeBundleRows(parseUkPriceBundleRows(rawBundle))) {
  const lane = laneForCategory[item.category];
  const drink = item.drinkLabel?.trim() ?? "";
  const pence = Math.round(item.priceGbp * 100);
  if (!lane || !londonIds.has(item.venueId) || item.standing !== "listed" || !item.sourceUrl || !recent(item.observedAt)) continue;
  if (!Number.isFinite(item.priceGbp) || item.priceGbp <= 0 || Math.abs(item.priceGbp * 100 - pence) >= 0.000001) continue;
  if (!drink || !isEligibleLandingNonBeerRow(lane, drink, item.servingSize, isNonAlcoholicDrink(drink))) continue;
  const current = rows[lane][item.venueId];
  if (bundleRowSupersedes(item, current)) rows[lane][item.venueId] = item;
}
const prices = Object.fromEntries(Object.entries(rows).map(([lane, laneRows]) => [
  lane,
  Object.fromEntries(Object.entries(laneRows).map(([venueId, row]) => [venueId, Math.round(row.priceGbp * 100)])),
]));
const output = resolve(root, "public/data/london-nonbeer-listed.json");
await writeFile(output, `${JSON.stringify({ version: 1, prices })}\n`);
const { size } = await import("node:fs/promises").then(({ stat }) => stat(output));
console.log(`Wrote ${output} (${size} bytes)`);
