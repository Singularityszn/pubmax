import { stripOperatorSuffix } from "@/lib/venueOperatorSuffix.mjs";

/**
 * The pub name a reader sees: the dataset's name without an operator suffix
 * ("The Moon on the Hill - JD Wetherspoon" reads "The Moon on the Hill"). The
 * suffix is spelling, not the pub's name (lib/venueOperatorSuffix.mjs owns the
 * pattern). Applied where a loader builds a reader-facing venue, never to the
 * raw row, so ids and grouping keys keep the name the dataset files.
 */
export function displayVenueName(name: string): string {
  return stripOperatorSuffix(name);
}

/**
 * The dataset's own name, kept beside the shown name only when the two
 * differ, so identity joins and search ("wetherspoon") still read it. Absent
 * when the names agree, so no payload grows for the common case.
 */
export function venueSourceNameField(
  name: string,
  shown: string = displayVenueName(name),
): { sourceName?: string } {
  return shown === name ? {} : { sourceName: name };
}

/**
 * The names a reader-facing venue takes from a slim row. The build already
 * cleaned `name` and kept the dataset's name as `sourceName`
 * (lib/curatedVenueName.mjs), so the row's own `sourceName` wins.
 */
export function slimVenueNameFields(row: { name: string; sourceName?: unknown }): {
  name: string;
  sourceName?: string;
} {
  return {
    name: displayVenueName(row.name),
    ...(typeof row.sourceName === "string" && row.sourceName
      ? { sourceName: row.sourceName }
      : venueSourceNameField(row.name)),
  };
}

export type VenueAreaSource = {
  locality?: string | null;
  primaryBorough?: string | null;
};

/** Use neighbourhood locality for readers, with borough as honest fallback. */
export function venueAreaLabel(venue: VenueAreaSource): string {
  const locality = venue.locality?.trim();
  const specificLocality =
    locality && !/^(?:london|greater london)$/i.test(locality) ? locality : null;
  return specificLocality || venue.primaryBorough?.trim() || "London";
}

/** Remove a stray comma-separated "Greater" token from display addresses. */
export function displayVenueAddress(address: string): string {
  return address
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part.toLowerCase() !== "greater")
    .join(", ");
}

const TRAILING_UK_POSTCODE = /(?:^|\s)([a-z]{1,2}\d[a-z\d]?)\s*(\d[a-z]{2})$/i;
// Some records go on after the postcode ("sutton sm1 1dj england"). "b1 2nd floor" holds no postcode.
const INNER_UK_POSTCODE = /\b[a-z]{1,2}\d[a-z\d]? \d(?!(?:st|nd|rd|th)\b)[a-z]{2}\b/gi;
const LOWER_JOINING_WORDS = new Set(["on", "upon", "le", "in", "the", "of", "and", "by"]);

function capitalised(word: string, first: boolean): string {
  if (word === "uk") return "UK";
  if (!first && LOWER_JOINING_WORDS.has(word)) return word;
  return word.replace(/^\p{L}/u, (letter) => letter.toUpperCase());
}

/**
 * An address as a reader writes it. Some records hold only a lower-case search
 * string ("headingley lane, leeds, ls6 1bl"), so a wholly lower-case address
 * gets capitalised words and an upper-case postcode. Any other address is kept
 * as recorded.
 */
export function readableVenueAddress(address: string): string {
  const shown = displayVenueAddress(address);
  if (shown !== shown.toLowerCase()) return shown;
  return shown
    .split(", ")
    .map((part) => {
      const postcode = TRAILING_UK_POSTCODE.exec(part);
      const words = (postcode ? part.slice(0, postcode.index) : part).trim();
      const place = words
        .split(" ")
        .filter(Boolean)
        .map((word, index) => word.split("-").map((piece, at) => capitalised(piece, index === 0 && at === 0)).join("-"))
        .join(" ")
        .replace(INNER_UK_POSTCODE, (code) => code.toUpperCase());
      return postcode ? [place, `${postcode[1]} ${postcode[2]}`.toUpperCase()].filter(Boolean).join(" ") : place;
    })
    .join(", ");
}
