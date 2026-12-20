export declare function allowedListingUrl(
  row: { sourceUrl?: unknown },
  source: { kind?: string; access: { allowed: boolean } } | undefined,
  host: string | null,
  isAllowed: (url: string) => boolean,
): URL | null;

export declare function listingPredatesOperator(
  row: { observedAt?: unknown; dateBasis?: string },
  url: URL,
  leftOn: string | undefined,
): boolean;
