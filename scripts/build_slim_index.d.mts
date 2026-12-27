import type { UkPriceBundleRow } from "../lib/ukPriceBundle";
import type { LegacyPriceEvidenceRow } from "../lib/legacyPriceEvidence.mjs";

export function buildSlimPriceEvidence(
  prices: readonly LegacyPriceEvidenceRow[],
  cheapestPrice: number | null,
  onPintName?: (name: string) => void,
): { cheapestPint?: string; measure?: string; priceSource?: string; priceObservedAt?: string };
export function slimLocalityField(locality: string | undefined): { locality?: string };
export function priceDatasetDigestFor(slim: unknown, detailText: string, selectionSources: readonly (string | Buffer)[]): string;

export type SlimCurationInput = {
  pub_name?: unknown;
  address?: unknown;
  description?: unknown;
  comment?: unknown;
  price_gbp?: number | null;
  source_datasets?: unknown;
};

export type SlimDrinkHintInput = {
  pint_name?: unknown;
  comment?: unknown;
  description?: unknown;
  cocktails?: unknown;
};

export function buildCurationHints(prices: readonly SlimCurationInput[]): {
  nearWater: boolean;
  hasStory: boolean;
};

export function buildDrinkHints(prices: readonly SlimDrinkHintInput[]): {
  drinkCategories: string[];
  drinkBrands: string[];
  drinkText: string;
};

export function assertCurrentFamousVenueRows<
  T extends {
    id: string;
    observedAt: string;
    expiresAt: string;
  },
>(rows: T[], now: Date | number): T[];

export function canonicalFamousRows<T extends { id: string }>(rows: T[], aliases: Record<string, string>): T[];

export function famousRowsForRebuild<
  T extends {
    id: string;
    observedAt: string;
    expiresAt: string;
  },
>(
  seedRows: T[],
  options: {
    lastSlim: { generatedAt?: unknown; rows?: unknown } | null;
    removedIds: readonly string[];
    refreshAt: Date | null;
    aliases?: Record<string, string>;
  },
): { builtAt: Date; rows: T[] };

export function typeRelativePriceBands<
  T extends {
    id: string;
    kind: "bar" | "food" | "restaurant";
    anchor: { price: number };
  },
>(rows: readonly T[]): Map<string, 0 | 1 | 2>;

export function parsedBundleSlimHints(bundle: readonly UkPriceBundleRow[] | null): {
  softDrinkSubtypes: Map<string, Set<string>>;
  recordedPintVenueIds: Set<string> | null;
};

export function slimBundlePriceCoverage(
  slim: readonly { id: string; cheapestPrice: number | null }[],
  recordedPintVenueIds: ReadonlySet<string> | null,
): { bundlePricesChecked?: true; recordedPintVenueIds?: string[] };

export function slimChainPintVenueIds(
  slim: readonly { id: string; name: string; sourceName?: string; cheapestPrice: number | null; kind?: string }[],
  ukOsmPubs: readonly { curatedRef?: { id?: string }; website?: string | null; operator?: string | null; brewery?: string | null }[],
): string[];
