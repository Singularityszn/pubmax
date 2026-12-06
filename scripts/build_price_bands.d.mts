import type { PriceBandThresholds } from "../lib/priceBand";

export const PRICE_BANDS_PATH: string;

export type PriceBandTable = {
  rule: string;
  asOf: string;
  minSample: number;
  all: PriceBandThresholds;
  cities: Record<string, PriceBandThresholds>;
  sampleSizes: Record<string, number>;
};

/** The pint prices the map can band among one pack's rows on the `asOf` day. */
export function cityPintPrices(
  rows: ReadonlyArray<{ kind?: unknown; cheapestPrice?: unknown; priceObservedAt?: string | null }>,
  asOf: string,
): number[];

/** Pint prices per enabled city, read from the packs on disk. */
export function readCityPintPrices(asOf: string, root?: string): Promise<Map<string, number[]>>;

/** The table lib/priceBand.ts reads. Pure over the per-city price lists. */
export function buildPriceBandTable(
  byCity: Map<string, number[]>,
  asOf: string,
  minSample?: number,
): PriceBandTable;
