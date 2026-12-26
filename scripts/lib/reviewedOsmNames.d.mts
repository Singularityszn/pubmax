export function publishedOsmName(place: { osmId?: string; name?: string; nameEvidence?: string } | undefined): string;
export function unnamedPubEvidence(place: Record<string, unknown>, tags: Record<string, unknown>): string | null;
