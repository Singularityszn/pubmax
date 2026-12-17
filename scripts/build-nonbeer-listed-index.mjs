import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { drinkSubtypeFromText } from "../lib/drinkSubtypes.ts";
import { isPublicHttpUrl } from "../lib/harvest/sourcePolicy.ts";
import { isNonPublicVenue } from "../lib/venueKindFilters.ts";
import { selectListedPourObservations } from "../lib/landingNonBeerEligibility.ts";
import { recentCheapestPintPrice } from "../lib/cheapestPintFreshness.ts";
import { authoritativeBundleRows, parseUkPriceBundleRows } from "../lib/ukPriceBundle.ts";

const root = process.cwd();
const readJson = async (file) => JSON.parse(await readFile(resolve(root, file), "utf8"));
const [slim, rawBundle] = await Promise.all([
  readJson("public/data/venues_slim.json"),
  readJson("public/data/uk_prices/rows.json"),
]);
const venues = new Map((slim.rows ?? []).map((venue) => [venue.id, venue]));
const recent = recentCheapestPintPrice(new Date().toISOString().slice(0, 10));
const rows = authoritativeBundleRows(parseUkPriceBundleRows(rawBundle));
const prices = selectListedPourObservations(rows, venues, recent);

// Keep the named servings separate so a cheaper cola cannot set the water price.
prices.softDrinks = Object.create(null);
for (const row of rows) {
  if (row.category !== "soft-drink" || row.lane !== "site-harvest" || row.standing !== "listed") continue;
  const venue = venues.get(row.venueId);
  if (!venue || isNonPublicVenue(venue) || !isPublicHttpUrl(row.sourceUrl) || !row.drinkSubtype ||
      drinkSubtypeFromText(row.drinkLabel, row.category)?.id !== row.drinkSubtype) continue;
  const pricePence = Math.round(row.priceGbp * 100);
  if (!Number.isSafeInteger(pricePence) || pricePence / 100 !== row.priceGbp) continue;
  (prices.softDrinks[row.venueId] ??= []).push({
    pricePence, drink: row.drinkLabel, servingSize: row.servingSize === "unknown" ? null : row.servingSize ?? null,
    sourceUrl: row.sourceUrl, observedAt: row.observedAt,
  });
}
const output = resolve(root, "public/data/london-nonbeer-listed.json");
await writeFile(output, `${JSON.stringify({ version: 2, prices })}\n`);
const { size } = await import("node:fs/promises").then(({ stat }) => stat(output));
console.log(`Wrote ${output} (${size} bytes)`);
