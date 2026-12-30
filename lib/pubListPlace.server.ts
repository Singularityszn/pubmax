import "server-only";

import boundaries from "@/data/london_boroughs_simplified.json";
import stationData from "@/data/tfl_station_zones.json";
import { getCity, pointInCityBounds } from "@/lib/cities";
import type { BoroughBoundaryCollection } from "@/lib/londonBoroughClassifier";
import { LONDON_BOROUGH_NAMES } from "@/lib/londonBoroughNames.mjs";
import { boroughNameForPoint } from "@/lib/londonBoroughPoint.mjs";
import { getNightAreasForCity } from "@/lib/nightAreas";
import { wordsOnly } from "@/lib/ask/placePhrases";
import { getUkNationalPubRows } from "@/lib/ukNationalPubSearch.server";
import { fullPostcodeOutward } from "@/lib/venuePermalinkSlug";
import localityData from "@/public/data/london_localities.json";

type Point = { lat: number; lng: number };

/** Where a piece of pasted text places a pub. London carries the points of the areas it names. */
export type ListPlace = { kind: "london"; at: readonly Point[] } | { kind: "town"; town: string };

const londonPoints = new Map<string, boolean>();

export function isInLondon({ lat, lng }: Point): boolean {
  const key = `${lat},${lng}`;
  let inside = londonPoints.get(key);
  if (inside === undefined) {
    inside = pointInCityBounds(lat, lng, getCity("london"))
      && boroughNameForPoint(lat, lng, boundaries as BoroughBoundaryCollection) !== null;
    londonPoints.set(key, inside);
  }
  return inside;
}

const LONGEST_NAME = 5;
const TOWN_MIN_PUBS = 20;
/** A name before one of these words is part of another name: "London Road", "Kingston upon Hull". */
export const NOT_A_PLACE = /^(?:upon|street|st|road|rd|lane|way|avenue|terrace|place|square|close|drive|row|circus)$/;
// These towns are also everyday words. They need "in", or the whole text.
const EVERYDAY = new Set(["bath", "crook", "deal", "derby", "diss", "hyde", "leek", "mold", "reading", "rugby", "stone", "ware"]);

function buildPlaces() {
  const london = new Map<string, Point[]>([["london", []], ...LONDON_BOROUGH_NAMES.map((name): [string, Point[]] => [wordsOnly(name), []])]);
  const addLondon = (name: string, point: Point) => {
    const key = wordsOnly(name).replace(/^the /, "");
    london.set(key, [...(london.get(key) ?? []), point]);
  };
  for (const area of localityData.localities) addLondon(area.name, area);
  for (const station of stationData.stations) {
    if (pointInCityBounds(station.lat, station.lng, getCity("london"))) addLondon(station.name, station);
  }
  for (const area of getNightAreasForCity("london")) {
    for (const name of [area.name, ...area.aliases]) addLondon(name, area.centre);
  }

  // A town is the last part of a postal address. Enough pubs must share it to rule out streets and villages.
  const counts = new Map<string, number>();
  const outcodes = new Map<string, Point & { town: string }>();
  for (const pub of getUkNationalPubRows()?.values() ?? []) {
    const parts = pub.address.split(",").map((part) => part.trim());
    const town = wordsOnly(parts.findLast((part) => part && !/\d/.test(part)) ?? "");
    if (!town) continue;
    counts.set(town, (counts.get(town) ?? 0) + 1);
    const outcode = fullPostcodeOutward(pub.address);
    if (outcode && !outcodes.has(outcode)) outcodes.set(outcode, { lat: pub.lat, lng: pub.lng, town });
  }
  const towns = new Set([...counts].flatMap(([town, count]) =>
    count >= TOWN_MIN_PUBS && !town.startsWith("the ") && !NOT_A_PLACE.test(town.split(" ").at(-1) ?? "") ? [town] : []));
  return { london, towns, outcodes };
}

let places: ReturnType<typeof buildPlaces> | null = null;

/** Reads London, a known town, or null when unsure. A known London area always wins. */
export function readListPlace(text: string, wholeText = false): ListPlace | null {
  const { london, towns, outcodes } = places ??= buildPlaces();
  const words = wordsOnly(text).split(" ");
  const areas: Point[] = [];
  let inLondon = false;
  let town: string | null = null;
  for (let start = 0; start < words.length; start++) {
    for (let size = Math.min(LONGEST_NAME, words.length - start); size > 0; size--) {
      const name = words.slice(start, start + size).join(" ");
      const whole = size === words.length;
      const area = london.get(name);
      if (!area && !towns.has(name)) continue;
      if (wholeText && !whole) continue;
      if (NOT_A_PLACE.test(words[start + size] ?? "")) break;
      if (area) {
        inLondon = true;
        areas.push(...area);
      } else if (whole || !EVERYDAY.has(name) || /^(?:in|of|around|near)$/.test(words[start - 1] ?? "")) {
        town ??= name;
      }
      start += size - 1;
      break;
    }
  }
  if (inLondon) return { kind: "london", at: areas };
  if (town) return { kind: "town", town };

  const outcodeAt = words.findIndex((word, index) => outcodes.has(word)
    && (/^\d[a-z]{2}$/.test(words[index + 1] ?? "") || (index === words.length - 1 && words[index - 1] !== "the")));
  const outcode = outcodeAt >= 0 && (!wholeText || outcodeAt === 0) ? outcodes.get(words[outcodeAt] ?? "") : undefined;
  if (!outcode) return null;
  return isInLondon(outcode) ? { kind: "london", at: [] } : { kind: "town", town: outcode.town };
}
