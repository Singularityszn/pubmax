export type LegacyPriceEvidenceRow = {
  price_gbp?: number | null;
  pub_url?: string | null;
  scraped_at_values?: string | null;
  pint_name?: string | null;
  measure?: string | null;
};
export declare function legacyPintPriceObservedAt(price: LegacyPriceEvidenceRow, now?: number): string | null;
export declare function legacyPriceSeenAtPub(row: { has_individual_pub_page_row?: boolean | null; data_quality_notes?: string | null; pub_url?: string | null }): boolean;
export declare function legacyPriceReadOnlyOffBoroughMap(row: { has_raw_embedded_map_row?: boolean | null; has_individual_pub_page_row?: boolean | null; data_quality_notes?: string | null; pub_url?: string | null } | null | undefined): boolean;
export declare function namedLegacyPintPriceSource(price: LegacyPriceEvidenceRow): { label: string; url: string } | null;
export declare function legacyCheapestPriceRow<T extends LegacyPriceEvidenceRow>(prices: readonly T[], cheapestPrice: number | null): T | undefined;
export declare function legacyCheapestPriceEvidence(prices: readonly LegacyPriceEvidenceRow[], cheapestPrice: number | null, now?: number): { priceSource?: string; priceObservedAt?: string; cheapestPint?: string; measure?: string };
export declare function legacyCheapestPriceReadDay(prices: readonly LegacyPriceEvidenceRow[], cheapestPrice: number | null): string | null;
