export const PRICE_SUPERSEDED_REASONS: readonly ["operator_change"];

export type PriceSupersededReason = (typeof PRICE_SUPERSEDED_REASONS)[number];

export type PriceSuperseded = {
  reason: PriceSupersededReason;
  /** The operator that published the price and has since left. */
  operator: string;
  /** The YYYY-MM-DD day a source states the operator left. */
  left_on: string;
  /** What the sources state, in one or two sentences. */
  evidence: string;
  evidence_urls: string[];
  /** The day the marker was written. */
  recorded_on: string;
};

export const PINT_PRICE_BAND_GBP: Readonly<{ minGbp: 2; maxGbp: 12 }>;

type EligibilityRow = { app_price_id?: unknown; pub_name?: unknown; price_superseded?: unknown; price_gbp?: unknown } | null | undefined;

export function isSupersededPriceRow(row: { price_superseded?: unknown } | null | undefined): boolean;
export function isOutOfBandPriceRow(row: EligibilityRow): boolean;
export function isCurrentVenueRow(row: EligibilityRow): boolean;
export function isLivePriceRow(row: EligibilityRow): boolean;
export function isLivePintPriceRow(row: EligibilityRow & { pint_name?: unknown; measure?: unknown }): boolean;
type PublishedPintRow = {
  venueId?: unknown;
  menuOnly?: unknown;
  category?: unknown;
  priceGbp?: unknown;
  drinkLabel?: unknown;
  servingSize?: unknown;
  assumedPint?: unknown;
  standing?: unknown;
  lane?: unknown;
  sourceUrl?: unknown;
  publisher?: unknown;
  source?: { label?: unknown; url?: unknown };
};
export function isPrintedPintSize(size: unknown): boolean;
export function isKnightsDraughtPint(row: unknown): boolean;
export function hasIrishPintSize(row: PublishedPintRow | null | undefined): boolean;
export function hasOfferTerms(value: unknown): boolean;
export function irishProductText(label: unknown): unknown;
export function namesSinglePint(label: unknown): boolean;
export function meetsPublishedPintBand(row: PublishedPintRow): boolean;
export function isLivePintBundleRow(row: PublishedPintRow | null | undefined): boolean;
export function isStatedLivePintBundleRow(row: PublishedPintRow | null | undefined): boolean;
export function priceSupersededErrors(row: { price_superseded?: unknown } | null | undefined): string[];
