import { readableVenueAddress } from "@/lib/venueDisplay";

const FIELD_POSTCODE = /(?:^|[\s-]+)[a-z]{1,2}\d[a-z\d]?(?:\s*\d[a-z]{2})?$/i;
const FIELD_COUNTRY = /\s+(?:uk|united kingdom|england|scotland|wales)$/i;
const WIDE_PLACE = /^(?:(?:greater )?london|uk|united kingdom|england|scotland|wales)$/i;
const UNIT_FIELD = /^(?:units?|arch(?:es)?|shops?|suites?|flats?)\s+[\w&/-]+$/i;
const FLOOR = /^(?:\d+(?:st|nd|rd|th)?|ground|first|second|third|upper|lower) floor$/i;
const WORD = /\p{L}{3}/u;

/**
 * The street a pub stands on, with its number, or the part of town when the
 * record has no street. Records often put the number in a field of its own
 * ("28a, jamestown road, camden"). A number, a unit, a postcode, the borough
 * or the pub's own name is never the answer by itself, so this can be empty.
 */
export function venueStreetLine({ address, name, borough }: { address: string; name: string; borough: string }): string {
  const pub = name.trim().toLowerCase();
  const area = borough.trim().toLowerCase();
  const fields = readableVenueAddress(address).split(", ")
    .map((field) => field.replace(FIELD_COUNTRY, "").replace(FIELD_POSTCODE, "").trim())
    .filter(Boolean);
  let number = "";
  for (const [index, field] of fields.entries()) {
    if (/^\d/.test(field) && !WORD.test(field)) {
      number = [number, field].filter(Boolean).join(", ");
      continue;
    }
    const label = field.toLowerCase();
    if (!WORD.test(field) || UNIT_FIELD.test(field) || FLOOR.test(field) || WIDE_PLACE.test(field)) continue;
    if (label === area || label === `city of ${area}`) continue;
    // Lots Road is both the pub's name and the street after its house number.
    if (!number && label === pub) continue;
    if (!number || (index === fields.length - 1 && label !== pub)) return field;
    return /^\d/.test(field) ? `${number}, ${field}` : `${number} ${field}`;
  }
  return "";
}
