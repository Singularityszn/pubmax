export interface ReviewedPlace {
  osmId?: string | null;
  address?: unknown;
  postcode?: unknown;
  lat?: unknown;
  lng?: unknown;
}

export function areReviewedSeparatePubs(place: ReviewedPlace, venueId: string): boolean;
export function reviewedVenueId(osmId: string, venueId: string | null | undefined): string | null;
export function withReviewedOwners<T extends { osmId: string; venueId?: string | null }>(rows: readonly T[]): T[];
