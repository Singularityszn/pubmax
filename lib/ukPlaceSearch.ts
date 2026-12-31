import { inPubMapBounds } from "@/lib/pubMapBounds.mjs";
import { haversineKm } from "@/lib/haversine";
import {
  displayUkPlaceName,
  isPublishableUkPlaceName,
} from "@/lib/ukPlaceName.mjs";

export const UK_PLACE_INDEX_PATH = "/data/uk_base/places.json";

/**
 * How far a browser's read of that index has got.
 *
 * It lives here, beside the path and the parser, so a surface deciding what to
 * SAY about a lookup reads the same four words as the hook running it, without
 * a server module having to reach into a client one for the vocabulary.
 */
export type UkPlaceIndexStatus = "idle" | "loading" | "ready" | "error";

type UkPlaceKind = "city" | "town" | "village" | "place" | "suburb";

export type UkPlace = {
  name: string;
  lat: number;
  lng: number;
  kind: UkPlaceKind;
  /** Postcode area or country, used only to disambiguate. */
  context: string;
  /**
   * `normaliseUkPlaceQuery(name)`, derived once when the index is parsed.
   * Every keystroke filters and sorts 7.5k rows, so re-deriving it per compare
   * put hundreds of milliseconds of NFKD normalisation on the phone's main
   * thread for the first two characters typed.
   */
  search: string;
};

const KINDS = new Set<UkPlaceKind>(["city", "town", "village", "place", "suburb"]);
export const UK_PLACE_KIND_RANK: Record<UkPlaceKind, number> = {
  city: 0,
  town: 1,
  village: 2,
  place: 3,
  suburb: 4,
};

export function normaliseUkPlaceQuery(value: string): string {
  return value
    .trim()
    .replace(/\s+/g, " ")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("en-GB");
}

/** A single exact place leads partial pub names in both the opening search and the loaded map. */
export function exactPlaceLeads(query: string, places: readonly { name: string }[], firstPub?: string): boolean {
  const [first, second] = places;
  if (!first) return false;
  const text = normaliseUkPlaceQuery(query);
  return normaliseUkPlaceQuery(first.name) === text
    && normaliseUkPlaceQuery(second?.name ?? "") !== text
    && normaliseUkPlaceQuery(firstPub ?? "") !== text;
}

export function parseUkPlaceIndex(raw: unknown): UkPlace[] {
  if (!raw || typeof raw !== "object") return [];
  const rows = (raw as { places?: unknown }).places;
  if (!Array.isArray(rows)) return [];
  const places: UkPlace[] = [];
  const seen = new Set<string>();
  for (const value of rows) {
    if (!Array.isArray(value) || value.length < 4 || value.length > 5) continue;
    const [rawName, rawLat, rawLng, rawKind, rawContext = ""] = value;
    if (
      typeof rawName !== "string" ||
      !isPublishableUkPlaceName(rawName) ||
      typeof rawLat !== "number" ||
      !Number.isFinite(rawLat) ||
      typeof rawLng !== "number" ||
      !Number.isFinite(rawLng) ||
      typeof rawKind !== "string" ||
      !KINDS.has(rawKind as UkPlaceKind) ||
      typeof rawContext !== "string" ||
      !inPubMapBounds(rawLat, rawLng)
    ) {
      continue;
    }
    const name = displayUkPlaceName(rawName);
    const context = rawContext.trim().slice(0, 8);
    const search = normaliseUkPlaceQuery(name);
    const key = `${search}\0${rawLat}\0${rawLng}`;
    if (seen.has(key)) continue;
    seen.add(key);
    places.push({
      name,
      lat: rawLat,
      lng: rawLng,
      kind: rawKind as UkPlaceKind,
      context,
      search,
    });
  }
  return places;
}

function matchRank(name: string, query: string): number {
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  if (name.split(" ").some((part) => part.startsWith(query))) return 2;
  return 3;
}

export function searchUkPlaces(
  query: string,
  places: readonly UkPlace[],
  excludedNames: readonly string[] = [],
  limit = 8,
): UkPlace[] {
  const normalizedQuery = normaliseUkPlaceQuery(query);
  if (normalizedQuery.length < 2 || limit <= 0) return [];
  const excluded = new Set(excludedNames.map(normaliseUkPlaceQuery));
  return places
    .filter(
      (place) =>
        !excluded.has(place.search) &&
        (place.search.startsWith(normalizedQuery) || place.search.includes(` ${normalizedQuery}`)),
    )
    .sort((left, right) => {
      return (
        matchRank(left.search, normalizedQuery) -
          matchRank(right.search, normalizedQuery) ||
        UK_PLACE_KIND_RANK[left.kind] - UK_PLACE_KIND_RANK[right.kind] ||
        left.name.localeCompare(right.name, "en-GB") ||
        left.context.localeCompare(right.context, "en-GB") ||
        left.lat - right.lat ||
        left.lng - right.lng
      );
    })
    .slice(0, limit);
}

/** The place a link names, once the index holds that name. The nearest one of that name answers. */
export function indexedUkPlace(
  params: Pick<URLSearchParams, "get">,
  places: readonly UkPlace[],
): UkPlace | null {
  const search = normaliseUkPlaceQuery(params.get("place") ?? "");
  const at: [number, number] = [Number(params.get("lng")), Number(params.get("lat"))];
  if (!search || !at.every(Number.isFinite)) return null;
  const away = ({ lat, lng }: UkPlace) => haversineKm(at, [lng, lat]);
  return places.filter((place) => place.search === search).sort((a, b) => away(a) - away(b))[0] ?? null;
}
