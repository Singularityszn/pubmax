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
import reviewedLondonLinks from "./reviewedLondonLinks.json" with { type: "json" };

// Real names that contain a title mark. These are never cut. Add a name here
// only when the pub's own sign or site uses the mark.
const REAL_NAMES_WITH_TITLE_MARKS = new Set([]);

// A source name that is a label, not the pub's name. Each entry names the
// record that gives the pub's own name.
const VERIFIED_SHOWN_NAMES = new Map([
  // The Bell, 29 Bush Lane EC4R 0AN: OSM way/155428083 and FHRS 1418170.
  ["Bell Bush Lane EC4", "The Bell"],
  ["The Pheonix", "The Phoenix"],
  ["Pheonix", "Phoenix"],
  ["Three Crowns (Picaddilly)", "Three Crowns (Piccadilly)"],
  ["The Prince Of Wales", "The Prince of Wales"],
  ["The Toucan,", "The Toucan"],
  // Names the price source files partly in lower case. Only the capitals change.
  ["The Montagu pyke (Wetherspoons)", "The Montagu Pyke"],
  ["The Montagu pyke", "The Montagu Pyke"],
  ["Fox on the green", "Fox on the Green"],
  ["The york", "The York"],
  ["The horniman at hays", "The Horniman at Hays"],
  ["The minories", "The Minories"],
  ["The kings head", "The Kings Head"],
  ["Old ship pub & hotel Hackney", "Old Ship Pub & Hotel Hackney"],
  ["Paya & Horse Pub gallery", "Paya & Horse Pub Gallery"],
]);

// A reviewed rename (lib/reviewedLondonLinks.json): the pub now trades under its
// OSM name. Shown only for that curated id beside its former label.
const REVIEWED_RENAMES = new Map(
  reviewedLondonLinks.filter((link) => link.sourceName).map((link) => [link.id, link]),
);

const REVIEWED_ADDRESSES = new Map([
  ...reviewedLondonLinks.filter((link) => link.displayAddress).map((link) => [link.id, link]),
  // OSM way/465306933 and the pub's menu both give number 47. Number 13 shares the postcode.
  ["venue-o6mz8c", {
    sourceName: "King Edward VII, Stratford",
    sourceAddress: "Newham, Greater London",
    displayAddress: "47 Broadway, London, E15 4BQ",
  }],
]);

/** A reviewed correction can change while the source rows stay identical. */
export function reviewedVenueAddressInputs() {
  return JSON.stringify([...REVIEWED_ADDRESSES].map(([id, { sourceName, sourceAddress, displayAddress }]) =>
    [id, sourceName, sourceAddress, displayAddress]));
}

/** The displayed address can change without changing the raw row used for the venue id. */
export function reviewedVenueAddress(address, id, sourceName) {
  const link = REVIEWED_ADDRESSES.get(id);
  return link?.displayAddress &&
    link.sourceAddress === address &&
    link.sourceName === sourceName
    ? link.displayAddress
    : address;
}

// " | ", " - " and ": " separate a page title's parts. The first part is the name.
const TITLE_SEPARATOR_RE = /\s*\|\s*|\s+[-–—]\s+|:\s+/;
// "Ship Tavern, London" names the city a page title adds, not the pub.
const CITY_TAIL_RE = /\s*,\s*london$/i;
// "The Abbey Tavern Pub | Kentish Town": the word before the bar describes the place.
const DESCRIPTOR_BEFORE_PIPE_RE = /\s+pub\s*\|.*$/i;

/**
 * The curated venue's name without its operator suffix and page-title parts.
 * A name that would come back empty comes back as it was. So does a name whose
 * cut part is the only word that the bar is not public ("The Three Tuns - LSE
 * Student Union"): the name is the only access evidence the public rankings
 * and plans read (lib/nonPublicVenueName.mjs).
 */
export function cleanVenueName(name, id) {
  const raw = String(name ?? "").trim();
  // OSM way/547522399 and the pub's website identify 37 Whitehall, SW1A 2BX.
  if (id === "venue-698bu3" && raw === "The Old Spades") return "The Old Shades";
  const renamed = REVIEWED_RENAMES.get(id);
  if (renamed && renamed.sourceName === raw) return renamed.name;
  if (REAL_NAMES_WITH_TITLE_MARKS.has(raw)) return raw;
  const verified = VERIFIED_SHOWN_NAMES.get(raw);
  if (verified) return verified;
  const clean = stripOperatorSuffix(raw)
    .replace(DESCRIPTOR_BEFORE_PIPE_RE, "")
    .split(TITLE_SEPARATOR_RE)[0]
    .replace(CITY_TAIL_RE, "")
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
  const id = row?.id;
  const clean = cleanVenueName(name, id);
  if (clean !== name) {
    errors.push(`name "${name}" reads like a page title; the pipeline shows "${clean}"`);
  }
  if (row?.sourceName !== undefined) {
    const source = String(row.sourceName);
    const sourceClean = cleanVenueName(source, id);
    if (source === name) {
      errors.push(`sourceName "${source}" repeats the shown name`);
    } else if (sourceClean !== name) {
      errors.push(`sourceName "${source}" cleans to "${sourceClean}", not the shown name "${name}"`);
    }
  }
  return errors;
}
