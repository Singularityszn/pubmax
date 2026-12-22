import placeNames from "@/lib/ask/placeNames.generated.json";
import { LONDON_BOROUGH_NAMES } from "@/lib/londonBoroughNames.mjs";

/** Lower-case words only: "&" reads as "and", apostrophes drop, other marks split. */
export function wordsOnly(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['\u2019\u2018]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Place names of two or more words, including boroughs joined by "and". */
export const PLACE_PHRASES: readonly string[][] = [
  ...new Set(
    [
      ...LONDON_BOROUGH_NAMES,
      ...placeNames.nightAreas.flatMap((area) => [area.name, ...area.aliases, ...area.transportAnchors]),
      ...placeNames.localityNames,
      ...placeNames.stationNames,
    ].map(wordsOnly),
  ),
]
  .map((phrase) => phrase.split(" "))
  .filter((words) => words.length > 1);

export function isKnownAskPlacePhrase(value: string): boolean {
  const phrase = wordsOnly(value).replace(/^the\s+/, "");
  return PLACE_PHRASES.some((words) => words.join(" ") === phrase);
}
