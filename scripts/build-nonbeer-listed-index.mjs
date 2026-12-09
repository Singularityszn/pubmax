import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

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
const prices = selectListedPourObservations(authoritativeBundleRows(parseUkPriceBundleRows(rawBundle)), venues, recent);
const output = resolve(root, "public/data/london-nonbeer-listed.json");
await writeFile(output, `${JSON.stringify({ version: 2, prices })}\n`);
const { size } = await import("node:fs/promises").then(({ stat }) => stat(output));
console.log(`Wrote ${output} (${size} bytes)`);
