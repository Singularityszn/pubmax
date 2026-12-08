import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { LONDON_BOROUGH_TILES, POUR_LANES, type PourDrinkRow, type PourLane, type PourLaneId } from "@/lib/landingPourData";
import { recentCheapestPintPrice } from "@/lib/cheapestPintFreshness";
import { isNonAlcoholicDrink } from "@/lib/nonAlcoholicDrinks";
import { isLivePintBundleRow, isLivePintPriceRow } from "@/lib/priceRowEligibility.mjs";
import { authoritativeBundleRows, parseUkPriceBundleRows } from "@/lib/ukPriceBundle";

type SnapshotRow = PourDrinkRow & { venueId: string; source: string; observedAt: string };
type SlimVenue = { id: string; name: string; borough: string; lat: number; lng: number };
type PintRow = { app_price_id: string; pub_name: string; pint_name: string; price_gbp: number; latitude: number; longitude: number; primary_borough: string; pub_url: string; scraped_at_values: string; price_superseded?: unknown; has_individual_pub_page_row?: boolean; data_quality_notes?: string };

const boroughs = new Map(LONDON_BOROUGH_TILES.map(({ name }) => [name.toLowerCase(), name]));
const laneForCategory: Record<string, PourLaneId> = { beer: "beer", wine: "wine", cocktail: "cocktail", "alcohol-free": "af", coffee: "coffee" };
const nonAlcoholicCocktail = /\b(?:mocktail|virgin|no[ -]alcohol|non[ -]alcoholic|alcohol[ -]free|zero[ -]proof|0[.,]0\s*%?)\b/i;

async function readTextOrNull(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch {
    return null;
  }
}

function exactPence(price: unknown): number | null {
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) return null;
  const pence = Math.round(price * 100);
  return Math.abs(price * 100 - pence) < 0.000001 ? pence : null;
}

function distributed(rows: SnapshotRow[], limit: number): SnapshotRow[] {
  if (rows.length <= limit) return rows;
  return Array.from({ length: limit }, (_, index) => rows[Math.round(index * (rows.length - 1) / (limit - 1))]!);
}

function cleanDrink(value: string): string | null {
  const drink = value.trim();
  if (
    !drink ||
    drink.length > 56 ||
    !/^[A-Z0-9]/.test(drink) ||
    /\b(?:kcal|kcals|calories)\b/i.test(drink) ||
    /\d\s*kcal/i.test(drink) ||
    /^(?:and|with|or|a|the)\s/i.test(drink) ||
    /\(Our\b/i.test(drink)
  ) {
    return null;
  }
  return drink === drink.toUpperCase() ? drink.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase()) : drink;
}

export async function loadLandingPourLanes(): Promise<readonly PourLane[]> {
  const [slimData, rawPints, rawBundle] = await Promise.all([
    readTextOrNull(path.join(process.cwd(), "public", "data", "venues_slim.json")),
    readTextOrNull(path.join(process.cwd(), "public", "data", "pint_prices_app_dataset.json")),
    readTextOrNull(path.join(process.cwd(), "public", "data", "uk_prices", "rows.json")),
  ]);
  const slimRows = (slimData && typeof slimData === "object" && "rows" in slimData && Array.isArray(slimData.rows) ? slimData.rows : []) as SlimVenue[];
  const venues = new Map(slimRows.filter((venue) => typeof venue.id === "string" && typeof venue.name === "string").map((venue) => [venue.id, venue]));
  const venueByPoint = new Map(slimRows.map((venue) => [`${venue.name?.toLowerCase()}|${venue.lat}|${venue.lng}`, venue]));
  const rows: Record<PourLaneId, SnapshotRow[]> = { beer: [], wine: [], cocktail: [], af: [], coffee: [] };

  const recent = recentCheapestPintPrice(new Date().toISOString().slice(0, 10));
  if (Array.isArray(rawPints)) {
    for (const item of rawPints as PintRow[]) {
      const pence = exactPence(item.price_gbp);
      const borough = boroughs.get(item.primary_borough?.toLowerCase());
      const drink = cleanDrink(item.pint_name ?? "");
      const observedAt = (item.scraped_at_values ?? "").split("|").sort().at(-1) ?? "";
      if (!pence || !borough || !item.pub_name || !drink || !item.pub_url || !recent(observedAt) || !item.has_individual_pub_page_row || item.data_quality_notes?.includes("not_found_on_individual_pub_page_extract") || !isLivePintPriceRow(item)) continue;
      const venue = venueByPoint.get(`${item.pub_name.toLowerCase()}|${item.latitude}|${item.longitude}`);
      if (!venue || !venues.has(venue.id)) continue;
      rows.beer.push({ id: item.app_price_id, pricePence: pence, drink, pub: venue.name, borough, source: item.pub_url, observedAt, venueId: venue.id });
    }
  }

  for (const item of authoritativeBundleRows(parseUkPriceBundleRows(rawBundle))) {
    const lane = laneForCategory[item.category];
    const venue = venues.get(item.venueId);
    const borough = boroughs.get((venue?.borough ?? item.londonBorough ?? "").toLowerCase());
    const pub = venue?.name ?? item.name;
    const pence = exactPence(item.priceGbp);
    const drink = cleanDrink(item.drinkLabel ?? "");
    if (!venue || !lane || item.standing !== "listed" || !pence || !borough || !pub || !drink || !item.sourceUrl || !recent(item.observedAt)) continue;
    if (lane === "beer" && !isLivePintBundleRow(item)) continue;
    if (lane === "cocktail" && (isNonAlcoholicDrink(drink) || nonAlcoholicCocktail.test(drink))) continue;
    if (lane === "coffee" && !/\bflat\s+white\b/i.test(drink)) continue;
    if (lane === "wine" && !/\b(?:125|175|250)\s*ml\b/i.test(item.servingSize ?? "")) continue;
    if (lane === "af" && /\b(?:bottle|btl|750\s*ml)\b/i.test(item.servingSize ?? "")) continue;
    const serving = item.servingSize && item.servingSize !== "unknown" && !drink.toLowerCase().includes(item.servingSize.toLowerCase()) ? `, ${item.servingSize}` : "";
    rows[lane].push({ id: `${lane}-${item.venueId}-${rows[lane].length}`, venueId: item.venueId, pricePence: pence, drink: drink + serving, pub, borough, source: item.sourceUrl, observedAt: item.observedAt });
  }

  return POUR_LANES.map((lane) => {
    const latest = new Map<string, SnapshotRow>();
    for (const row of rows[lane.id]) {
      const key = row.venueId ?? `${row.pub.toLowerCase()}|${row.borough}`;
      const previous = latest.get(key);
      const day = row.observedAt.slice(0, 10);
      const previousDay = previous?.observedAt.slice(0, 10) ?? "";
      if (!previous || day > previousDay || (day === previousDay && row.pricePence < previous.pricePence)) latest.set(key, row);
    }
    const sorted = [...latest.values()].sort((a, b) => a.pricePence - b.pricePence || a.pub.localeCompare(b.pub));
    const boroughMinPence: Record<string, number> = {};
    const priceHistogram: Record<number, number> = {};
    for (const row of sorted) {
      boroughMinPence[row.borough] = Math.min(boroughMinPence[row.borough] ?? Infinity, row.pricePence);
      const bucket = Math.ceil(row.pricePence / 10) * 10;
      priceHistogram[bucket] = (priceHistogram[bucket] ?? 0) + 1;
    }
    const sampled = new Map(sorted.slice(0, 4).map((row) => [row.venueId, row]));
    const tierBuckets = new Set<number>();
    for (const row of sorted) {
      const bucket = Math.ceil(row.pricePence / 10) * 10;
      if (!tierBuckets.has(bucket)) {
        tierBuckets.add(bucket);
        sampled.set(row.venueId, row);
      }
    }
    for (const row of distributed(sorted, 16)) sampled.set(row.venueId, row);
    return {
      ...lane,
      boroughMinPence,
      priceHistogram,
      rows: [...sampled.values()].sort((a, b) => a.pricePence - b.pricePence || a.pub.localeCompare(b.pub)).map(({ venueId, pricePence, drink, pub, borough }, index) => ({
        id: `${lane.id}-${index}`,
        ...(venueId ? { venueId } : {}),
        pricePence,
        drink,
        pub,
        borough,
      })),
    };
  });
}
