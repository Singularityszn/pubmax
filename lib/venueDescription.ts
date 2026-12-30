import { presentableNightOutPlaceDescription } from "@/lib/nightOutPlaceContract.mjs";

// The scraped price listing carries two kinds of description: one-line facts
// ("pub on Farringdon Street, City of London") and long brochure copy written
// by a model. Long text prints only when the venue cites where it came from.
const MAX_UNSOURCED_LENGTH = 140;

// Notes our own import scripts left in the description column.
const IMPORT_NOTE =
  /\bfrom scrape\b|\bgazetteer seed\b|\bguide-highlighted\b|\bfirst-party\b|\bgarden guides\.$/i;

/** The pub description that is fit to print, or null. */
export function presentableVenueDescription(venue: {
  description: string;
  storySourceUrl?: string;
}): string | null {
  const text = presentableNightOutPlaceDescription(venue.description);
  if (!text || IMPORT_NOTE.test(text)) return null;
  return venue.storySourceUrl || text.length <= MAX_UNSOURCED_LENGTH ? text : null;
}
