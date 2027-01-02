const aliases = new Map<string, string>(JSON.parse(process.env.NEXT_PUBLIC_VENUE_ALIASES!));

export function canonicalBundledVenueId(id: string): string {
  return aliases.get(id) ?? id;
}
