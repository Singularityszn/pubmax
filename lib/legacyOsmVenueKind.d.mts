export const CORRECTED_VENUE_KINDS: readonly ["bar", "restaurant"];

export function venueKindCorrectionKey(name: unknown, address: unknown): string;

export function legacyOsmVenueKind(rows: readonly {
  pub_name?: unknown;
  address?: unknown;
  data_quality_notes?: unknown;
  comment?: unknown;
}[]): (typeof CORRECTED_VENUE_KINDS)[number] | undefined;
