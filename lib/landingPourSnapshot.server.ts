import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { LONDON_BOROUGHS, POUR_LANES, pickPourPreview, type PourDrinkRow, type PourLane, type PourLaneId } from "@/lib/landingPourData";
import { recentCheapestPintPrice } from "@/lib/cheapestPintFreshness";
import { isBeerPintBundleRow, isBeerPintPriceRow } from "@/lib/beerPintServing";
import { isBranchBeerMenu } from "@/lib/branchPriceSource";
import { authoritativeBundleRows } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { londonPubsBeyond } from "@/lib/londonBasePubs.server";
import { listedPourDrinkLabel } from "@/lib/listedPourObservation";
import { listedBeerPints } from "@/lib/listedBeerPrices.server";
import type { MapListedIndex } from "@/lib/nonBeerListedRead";
import { LISTED_POUR_LANES } from "@/lib/pourServing";
import { cheapestDrinkOfNewestReading } from "@/lib/priceObservationDate";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { VenueKind } from "@/lib/venues";
import index from "@/public/data/london-nonbeer-listed.json";

type SnapshotRow = PourDrinkRow & { venueId: string; source: string; observedAt: string };
type SlimVenue = { id: string; name: string; borough: string; lat: number; lng: number; kind?: VenueKind };
type PintRow = { app_price_id: string; pub_name: string; pint_name: string; price_gbp: number; latitude: number; longitude: number; primary_borough: string; pub_url: string; scraped_at_values: string; price_superseded?: unknown; has_individual_pub_page_row?: boolean; data_quality_notes?: string };

const boroughs = new Map(LONDON_BOROUGHS.map((name) => [name.toLowerCase(), name]));
const { prices }: { prices: MapListedIndex } = index;

/** A failed read throws. The landing then keeps its last good page, never a short count. */
async function readJson(filePath: string): Promise<unknown> {
  return JSON.parse(await readFile(filePath, "utf8"));
}

function exactPence(price: unknown): number | null {
  if (typeof price !== "number" || !Number.isFinite(price) || price <= 0) return null;
  const pence = Math.round(price * 100);
  return Math.abs(price * 100 - pence) < 0.000001 ? pence : null;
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
  const [slimData, rawPints, { byVenue }, guinness] = await Promise.all([
    readJson(path.join(process.cwd(), "public", "data", "venues_slim.json")),
    readJson(path.join(process.cwd(), "public", "data", "pint_prices_app_dataset.json")),
    ukPriceBundleRowsByVenue(),
    listedBeerPints("guinness"),
  ]);
  const slimRows = ((slimData && typeof slimData === "object" && "rows" in slimData && Array.isArray(slimData.rows) ? slimData.rows : []) as SlimVenue[]).filter((venue) => !isVerifiedClosedVenue(venue.id));
  const venues = new Map(slimRows.filter((venue) => typeof venue.id === "string" && typeof venue.name === "string").map((venue) => [venue.id, venue]));
  const venueByPoint = new Map(slimRows.map((venue) => [`${venue.name?.toLowerCase()}|${venue.lat}|${venue.lng}`, venue]));
  const mapVenues = new Map(venues);
  // Without the curated list, the pubs beyond it would read as the whole count.
  if (slimRows.length) for (const pub of await londonPubsBeyond(slimRows, (id) => byVenue.has(id))) venues.set(pub.id, pub);
  const rows = Object.fromEntries(POUR_LANES.map(({ id }) => [id, []])) as unknown as Record<PourLaneId, SnapshotRow[]>;

  const recent = recentCheapestPintPrice(new Date().toISOString().slice(0, 10));
  addPintDatasetRows(rawPints, venues, venueByPoint, recent, rows.beer);

  const mapped = [...byVenue.keys()].filter((id) => venues.has(id));
  const bundleRows = authoritativeBundleRows(mapped.flatMap((id) => byVenue.get(id) ?? []));
  for (const item of bundleRows) {
    const venue = venues.get(item.venueId);
    const borough = boroughs.get((venue?.borough ?? item.londonBorough ?? "").toLowerCase());
    const pub = venue?.name ?? item.name;
    if (!venue || item.standing !== "listed" || !pub || !item.sourceUrl || !recent(item.observedAt)) continue;
    if (item.category !== "beer" || !isBeerPintBundleRow(item)) continue;
    const pence = exactPence(item.priceGbp);
    const drink = cleanDrink(item.drinkLabel ?? "");
    if (!pence || !borough || !drink) continue;
    rows.beer.push({ id: `beer-${item.venueId}`, venueId: item.venueId, pricePence: pence, drink, pub, borough, source: item.sourceUrl, observedAt: item.observedAt });
  }
  addMapRows(mapVenues, guinness ?? [], rows);

  const isPub = (row: SnapshotRow) => isPublicRankablePub(venues.get(row.venueId)!);
  return POUR_LANES.map((lane) => summarizeLane(lane, rows[lane.id].filter(isPub)));
}

/** The map draws these drinks from the same two sources, so a count here is the count it opens with. */
function addMapRows(mapVenues: ReadonlyMap<string, SlimVenue>, guinness: NonNullable<Awaited<ReturnType<typeof listedBeerPints>>>, rows: Record<PourLaneId, SnapshotRow[]>) {
  for (const [venueId, pint] of guinness) {
    const venue = mapVenues.get(venueId);
    const borough = boroughs.get(venue?.borough?.toLowerCase() ?? "");
    const pence = exactPence(pint.priceGbp);
    if (!venue || !borough || !pence) continue;
    rows.guinness.push({ id: `guinness-${venueId}`, venueId, pricePence: pence, drink: cleanDrink(pint.name) ?? "Guinness", pub: venue.name, borough, source: pint.publisher?.url ?? "", observedAt: pint.observedAt ?? "" });
  }
  for (const lane of LISTED_POUR_LANES) {
    for (const [venueId, observation] of Object.entries(prices[lane] ?? {})) {
      const venue = mapVenues.get(venueId);
      if (!venue) continue;
      rows[lane].push({ id: `${lane}-${venueId}`, venueId, ...observation, drink: listedPourDrinkLabel(observation), pub: venue.name, borough: venue.borough, source: observation.sourceUrl });
    }
  }
}

function summarizeLane(lane: PourLane, rows: readonly SnapshotRow[]): PourLane {
  const byVenue = new Map<string, SnapshotRow[]>();
  for (const row of rows) {
    const venueRows = byVenue.get(row.venueId);
    if (venueRows) venueRows.push(row);
    else byVenue.set(row.venueId, [row]);
  }
  const latest: SnapshotRow[] = [];
  for (const venueRows of byVenue.values()) {
    const best = cheapestDrinkOfNewestReading(
      venueRows,
      (row) => row.drink.toLowerCase(),
      (row) => ({ observedAt: row.observedAt, priceGbp: row.pricePence / 100 }),
      Date.now(),
      (row) => lane.id === "beer" && isBranchBeerMenu(row.source),
    );
    if (best) latest.push(best);
  }
  const sorted = [...latest].sort((a, b) => a.pricePence - b.pricePence || a.pub.localeCompare(b.pub));
  const priceHistogram: Record<number, number> = {};
  for (const row of sorted) {
    const bucket = Math.ceil(row.pricePence / 10) * 10;
    priceHistogram[bucket] = (priceHistogram[bucket] ?? 0) + 1;
  }
  // Every row the phone list can show at any ten-pence budget.
  const sampled = new Map(Object.keys(priceHistogram).flatMap((budget) =>
    pickPourPreview(sorted.filter((row) => row.pricePence <= Number(budget))).map((row) => [row.venueId, row] as const)));
  const tierBuckets = new Set<number>();
  for (const row of sorted) {
    const bucket = Math.ceil(row.pricePence / 10) * 10;
    if (!tierBuckets.has(bucket)) {
      tierBuckets.add(bucket);
      sampled.set(row.venueId, row);
    }
  }
  return {
    ...lane,
    priceHistogram,
    rows: [...sampled.values()].sort((a, b) => a.pricePence - b.pricePence || a.pub.localeCompare(b.pub)).map(({ venueId, pricePence, drink, pub, borough }, index) => ({
      id: `${lane.id}-${index}`,
      venueId,
      pricePence,
      drink,
      pub,
      borough,
    })),
  };
}

function addPintDatasetRows(rawPints: unknown, venues: ReadonlyMap<string, SlimVenue>, venueByPoint: ReadonlyMap<string, SlimVenue>, recent: (date: string) => boolean, rows: SnapshotRow[]) {
  if (Array.isArray(rawPints)) {
    for (const item of rawPints as PintRow[]) {
      const pence = exactPence(item.price_gbp);
      const borough = boroughs.get(item.primary_borough?.toLowerCase());
      const drink = cleanDrink(item.pint_name ?? "");
      const observedAt = (item.scraped_at_values ?? "").split("|").sort().at(-1) ?? "";
      if (!pence || !borough || !item.pub_name || !drink || !item.pub_url || !recent(observedAt) || !item.has_individual_pub_page_row || item.data_quality_notes?.includes("not_found_on_individual_pub_page_extract") || !isBeerPintPriceRow(item)) continue;
      const venue = venueByPoint.get(`${item.pub_name.toLowerCase()}|${item.latitude}|${item.longitude}`);
      if (!venue || !venues.has(venue.id)) continue;
      rows.push({ id: item.app_price_id, pricePence: pence, drink, pub: venue.name, borough, source: item.pub_url, observedAt, venueId: venue.id });
    }
  }

}
