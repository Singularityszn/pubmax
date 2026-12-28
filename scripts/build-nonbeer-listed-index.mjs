import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { drinkSubtypeFromText } from "../lib/drinkSubtypes.ts";
import { isPublicHttpUrl } from "../lib/harvest/sourcePolicy.ts";
import { isNonPublicVenue } from "../lib/venueKindFilters.ts";
import { selectListedPourObservations } from "../lib/landingNonBeerEligibility.ts";
import { genuineTeaListing } from "../lib/genuineTea.ts";
import { formatDrinkTagName } from "../lib/drinkTagName.ts";
import { cheapestDrinkOfNewestReading } from "../lib/priceObservationDate.ts";
import { recentCheapestPintPrice } from "../lib/cheapestPintFreshness.ts";
import { authoritativeBundleRows, bundleRowSupersedes, parseUkPriceBundleRows } from "../lib/ukPriceBundle.ts";
import { expandUkPriceBundleRows, UK_PRICE_BUNDLE_VERSION } from "../lib/ukPriceBundleStorage.ts";

const root = process.cwd();
const readJson = async (file) => JSON.parse(await readFile(resolve(root, file), "utf8"));
const [slim, rawBundle] = await Promise.all([
  readJson("public/data/venues_slim.json"),
  readJson("public/data/uk_prices/rows.json"),
]);
const venues = new Map((slim.rows ?? []).map((venue) => [venue.id, venue]));
const recent = recentCheapestPintPrice(new Date().toISOString().slice(0, 10));
// Expand the whole pack first so a broken reference outside London still fails the build.
const localBundle = Array.isArray(rawBundle) || rawBundle?.version === UK_PRICE_BUNDLE_VERSION
  ? expandUkPriceBundleRows(rawBundle).filter((row) => venues.has(row?.venueId))
  : rawBundle;
const rows = authoritativeBundleRows(parseUkPriceBundleRows(localBundle));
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
// The tea lens: the cheapest hot tea for one on each pub's newest menu reading.
const teaRows = new Map();
for (const row of rows) {
  const tea = row.standing === "listed" ? genuineTeaListing(row) : null;
  const venue = tea && venues.get(row.venueId);
  if (!venue || isNonPublicVenue(venue) || !isPublicHttpUrl(row.sourceUrl) || !recent(row.observedAt)) continue;
  const pricePence = Math.round(row.priceGbp * 100);
  if (!Number.isSafeInteger(pricePence) || pricePence <= 0 || pricePence / 100 !== row.priceGbp) continue;
  const drink = formatDrinkTagName(row.drinkLabel.trim());
  const list = teaRows.get(row.venueId) ?? [];
  list.push({ priceColumn: row.priceColumn, observation: {
    pricePence, drink, servingSize: tea.serving, sourceUrl: row.sourceUrl, observedAt: row.observedAt,
  } });
  teaRows.set(row.venueId, list);
}
prices.tea = Object.create(null);
for (const [venueId, list] of teaRows) {
  const best = cheapestDrinkOfNewestReading(
    list,
    ({ observation, priceColumn }) => `${observation.drink.toLowerCase()}\0${observation.servingSize ?? ""}\0${priceColumn ?? ""}`,
    ({ observation }) => ({ observedAt: observation.observedAt, priceGbp: observation.pricePence / 100 }),
  );
  if (best) prices.tea[venueId] = best.observation;
}
// Keep tea pots for search examples separate from map filters. A Green Tea shot or an iced tea cocktail is not a pot of tea.
const pots = new Map();
for (const row of rows) {
  if (row.category !== "other" || row.lane !== "site-harvest" || row.standing !== "listed" ||
      !/^tea$/i.test(row.drinkLabel ?? "") || !/^pot$/i.test(row.servingSize ?? "")) continue;
  const venue = venues.get(row.venueId);
  if (!venue || isNonPublicVenue(venue) || !isPublicHttpUrl(row.sourceUrl) || !recent(row.observedAt)) continue;
  const pricePence = Math.round(row.priceGbp * 100);
  if (!Number.isSafeInteger(pricePence) || pricePence / 100 !== row.priceGbp) continue;
  if (bundleRowSupersedes(row, pots.get(row.venueId))) pots.set(row.venueId, { ...row, pricePence });
}
const teaPots = Object.fromEntries([...pots].map(([id, row]) => [id, {
  pricePence: row.pricePence, drink: row.drinkLabel, servingSize: row.servingSize,
  sourceUrl: row.sourceUrl, observedAt: row.observedAt,
}]));

const output = resolve(root, "public/data/london-nonbeer-listed.json");
await writeFile(output, `${JSON.stringify({ version: 2, prices, teaPots })}\n`);
const { size } = await import("node:fs/promises").then(({ stat }) => stat(output));
console.log(`Wrote ${output} (${size} bytes)`);
