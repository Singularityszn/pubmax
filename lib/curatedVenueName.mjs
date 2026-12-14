// The name a curated London venue shows, cleaned of the web page title it was
// collected with ("The Abbey Tavern Pub | Kentish Town", "Slug & Lettuce -
// Croydon", "Ship Tavern, London").
//
// Only the shown name changes. A venue id hashes the dataset's own name
// (lib/venues.ts#venueGroupingKey), so the raw name stays on the row and rides
// beside the clean one as `sourceName` for search and name-keyed joins.
// scripts/build_slim_index.mjs writes the clean name, lib/venues.ts shows the
// same name on the detail path, and scripts/validate-data.mjs fails a shipped
// name that still reads like a page title. Plain ESM with a `.d.mts` sidecar.
//
// The rule is for the curated layer only. A base-layer OSM name such as
// "Rendez - Vous" is a name a mapper typed, not a page title.
import { isNonPublicVenueName } from "./nonPublicVenueName.mjs";
import { stripOperatorSuffix } from "./venueOperatorSuffix.mjs";

// Real names that contain a title mark. These are never cut. Add a name here
// only when the pub's own sign or site uses the mark.
const REAL_NAMES_WITH_TITLE_MARKS = new Set([]);

// A source name that is a label, not the pub's name. Each entry names the
// record that gives the pub's own name.
const VERIFIED_SHOWN_NAMES = new Map([
  // The Bell, 29 Bush Lane EC4R 0AN: OSM way/155428083 and FHRS 1418170.
  ["Bell Bush Lane EC4", "The Bell"],
  // Spelling only. The dataset files two different pubs as "Pheonix": 348
  // Clapham Road SW9 9AR and 51 Moscow Road W2 4AL, whose operator page is
  // greeneking.co.uk/pubs/greater-london/phoenix. Neither sign drops the
  // second "o" of Phoenix.
  ["The Pheonix", "The Phoenix"],
  ["Pheonix", "Phoenix"],
  // 19 Babmaes Street SW1Y 6HD. The qualifier names Piccadilly; the dataset
  // transposes its middle letters.
  ["Three Crowns (Picaddilly)", "Three Crowns (Piccadilly)"],
  // 467-469 Brixton Road SW9 8HH. Every other Prince of Wales in the dataset
  // keeps "of" lower case; this record alone capitalises it.
  ["The Prince Of Wales", "The Prince of Wales"],
]);

// " | ", " - " and ": " separate a page title's parts. The first part is the name.
const TITLE_SEPARATOR_RE = /\s*\|\s*|\s+[-–—]\s+|:\s+/;
// "Ship Tavern, London" names the city a page title adds, not the pub.
const CITY_TAIL_RE = /\s*,\s*london$/i;
// "The Toucan," (19 Carlisle Street W1D 3BY) keeps the comma its source
// title ended with. No pub name ends in a comma or semicolon.
const TRAILING_PUNCTUATION_RE = /[\s,;]+$/;
// "The Abbey Tavern Pub | Kentish Town": the word before the bar describes the place.
const DESCRIPTOR_BEFORE_PIPE_RE = /\s+pub\s*\|.*$/i;

/**
 * The curated venue's name without its operator suffix and page-title parts.
 * A name that would come back empty comes back as it was. So does a name whose
 * cut part is the only word that the bar is not public ("The Three Tuns - LSE
 * Student Union"): the name is the only access evidence the public rankings
 * and plans read (lib/nonPublicVenueName.mjs).
 */
export function cleanVenueName(name) {
  const raw = String(name ?? "").trim();
  if (REAL_NAMES_WITH_TITLE_MARKS.has(raw)) return raw;
  const verified = VERIFIED_SHOWN_NAMES.get(raw);
  if (verified) return verified;
  const clean = stripOperatorSuffix(raw)
    .replace(DESCRIPTOR_BEFORE_PIPE_RE, "")
    .split(TITLE_SEPARATOR_RE)[0]
    .replace(CITY_TAIL_RE, "")
    .replace(TRAILING_PUNCTUATION_RE, "")
    .trim();
  if (!clean) return raw;
  return isNonPublicVenueName(raw) && !isNonPublicVenueName(clean) ? raw : clean;
}

/**
 * Why a shipped curated row's name is wrong, or nothing when it is right. The
 * shown name must be clean, and the dataset's name beside it must clean to it.
 */
export function curatedVenueNameErrors(row) {
  const name = String(row?.name ?? "");
  const errors = [];
  const clean = cleanVenueName(name);
  if (clean !== name) {
    errors.push(`name "${name}" reads like a page title; the pipeline shows "${clean}"`);
  }
  if (row?.sourceName !== undefined) {
    const source = String(row.sourceName);
    if (source === name) {
      errors.push(`sourceName "${source}" repeats the shown name`);
    } else if (cleanVenueName(source) !== name) {
      errors.push(`sourceName "${source}" cleans to "${cleanVenueName(source)}", not the shown name "${name}"`);
    }
  }
  return errors;
}
