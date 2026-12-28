export function publishedOsmName(place: {
  osmId?: string;
  name?: string;
  nameEvidence?: string;
  amenity?: string | null;
  address?: string | null;
  website?: string | null;
} | undefined): string;
export function unnamedPubEvidence(place: Record<string, unknown>, tags: Record<string, unknown>): string | null;
