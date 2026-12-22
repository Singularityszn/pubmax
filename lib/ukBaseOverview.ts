// The UK base layer seen below its zoom gate: one point per shard with
// named pubs or bars, clustered by MapLibre into bubbles that say the lowest
// listed pint inside, or a count (components/map/canvas/ukBaseOverviewLayers.ts).
//
// public/data/uk_base/README.md owns the count, price and delivery contract.
// scripts/build_uk_base_overview.mjs writes it from the published shards.

import { PINT_PRICE_BAND_GBP } from "@/lib/priceRowEligibility.mjs";
import { priceBandAreaAt, priceBandBucket } from "@/lib/priceBand";
import { discardBody } from "@/lib/responseBody";

const UK_BASE_OVERVIEW_PATH = "/data/uk_base/overview.json";
const UK_BASE_OVERVIEW_VERSION = 1;

export type UkBaseOverviewPoint = {
  lat: number;
  lng: number;
  count: number;
  /** The lowest listed pint, the pubs with a listed pint and the town of the cheapest one. */
  pint?: { pence: number; priced: number; area: string };
};

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function isOverviewRow(value: unknown): value is [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    Number.isFinite(value[0]) &&
    value[0] >= -90 &&
    value[0] <= 90 &&
    Number.isFinite(value[1]) &&
    value[1] >= -180 &&
    value[1] <= 180 &&
    Number.isInteger(value[2]) &&
    value[2] > 0
  );
}

function isOverviewPint(value: unknown, count: number): value is [number, number, string] {
  if (!Array.isArray(value) || value.length !== 3) return false;
  const [pence, priced, area] = value;
  return Number.isInteger(pence) && pence > 0 && pence <= PINT_PRICE_BAND_GBP.maxGbp * 100 &&
    Number.isInteger(priced) && priced > 0 && priced <= count &&
    typeof area === "string" && area.length > 0;
}

/** Null when the file is not the overview this client reads. A price it cannot read is left out. */
export function parseUkBaseOverview(value: unknown): UkBaseOverviewPoint[] | null {
  if (typeof value !== "object" || value === null) return null;
  const { version, cells, pints } = value as { version?: unknown; cells?: unknown; pints?: unknown };
  if (version !== UK_BASE_OVERVIEW_VERSION || !Array.isArray(cells)) return null;
  if (!cells.every(isOverviewRow)) return null;
  const aligned = Array.isArray(pints) && pints.length === cells.length ? pints : [];
  return cells.map(([lat, lng, count], index) => {
    const pint: unknown = aligned[index];
    if (!isOverviewPint(pint, count)) return { lat, lng, count };
    return { lat, lng, count, pint: { pence: pint[0], priced: pint[1], area: pint[2] } };
  });
}

/** The overview without the prices that the current drink choice or pint cap rules out. */
export function ukBaseOverviewWithin(
  points: readonly UkBaseOverviewPoint[],
  maxPintGbp: number | null,
): UkBaseOverviewPoint[] {
  return points.map((point) => point.pint && (maxPintGbp === null || point.pint.pence > Math.round(maxPintGbp * 100))
    ? { ...point, pint: undefined }
    : point);
}

export function ukBaseOverviewToGeoJSON(
  points: readonly UkBaseOverviewPoint[],
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const point of points) {
    features.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: [point.lng, point.lat] },
      properties: {
        n: point.count,
        // The names a city cluster gives its figure and its band (canvas/filters.ts).
        ...(point.pint ? {
          minPrice: point.pint.pence / 100,
          minPriceKey: point.pint.pence * 10 + priceBandBucket(point.pint.pence / 100, priceBandAreaAt(point.lat, point.lng)),
        } : {}),
      },
    });
  }
  return features.length > 0 ? { type: "FeatureCollection", features } : EMPTY;
}

let overviewPromise: Promise<UkBaseOverviewPoint[] | null> | null = null;

/** One read per session. A failed read is not kept, so the next zoom-out retries. */
export function loadUkBaseOverview(): Promise<UkBaseOverviewPoint[] | null> {
  if (!overviewPromise) {
    overviewPromise = fetch(UK_BASE_OVERVIEW_PATH)
      .then(async (response) => {
        if (!response.ok) {
          discardBody(response);
          return null;
        }
        return parseUkBaseOverview(await response.json());
      })
      .catch(() => null)
      .then((points) => {
        if (!points) overviewPromise = null;
        return points;
      });
  }
  return overviewPromise;
}

const NOTHING_DRAWN: readonly UkBaseOverviewPoint[] = [];
let drawn = NOTHING_DRAWN;
const drawnListeners = new Set<() => void>();

/** The map says which points it draws, so a list beside it needs no read of its own. */
export function publishDrawnUkBaseOverview(points: readonly UkBaseOverviewPoint[] | null): void {
  drawn = points ?? NOTHING_DRAWN;
  for (const listener of drawnListeners) listener();
}

export function drawnUkBaseOverview(): readonly UkBaseOverviewPoint[] {
  return drawn;
}

export function subscribeDrawnUkBaseOverview(listener: () => void): () => void {
  drawnListeners.add(listener);
  return () => { drawnListeners.delete(listener); };
}
