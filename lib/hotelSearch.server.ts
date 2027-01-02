import "server-only";

// Find a hotel by name, so its closest pubs can be shown.
// The list stays on the server. A phone gets only the rows it asked for.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { LONDON_BOROUGHS } from "@/lib/boroughs";
import { NO_HOTEL_MATCHES, saysHotel, STAY_WORDS, type Hotel, type HotelMatches } from "@/lib/hotels";
import { hotelWords } from "@/lib/hotelWords.mjs";
import { inPubMapBounds } from "@/lib/pubMapBounds.mjs";
import { UK_HOTELS_FILE } from "@/lib/ukHotelsFile.mjs";

const INDEX_FILE = join(/* turbopackIgnore: true */ process.cwd(), UK_HOTELS_FILE);

const KIND_LABELS = ["Hotel", "Hostel", "Motel", "Guest house"] as const;

/** "closest pub to the Ritz" and "pints near the Ritz" both ask about the Ritz. */
const NEAR_QUESTION = /^(?:(?:the|a|any) )?(?:(?:good|cheap|cheapest|closest|nearest|best) )?(?:pubs?|pints?|bars?|drinks?|beers?|guinness) (?:to|(?:near|nearest|closest|close|next|by|around|at)(?: to)?) /;
/** These words sit in most hotel names, so they never tell two hotels apart. */
const COMMON_WORDS = new Set([...STAY_WORDS, "the", "a", "an", "and", "by", "at", "of", "in", "near", "to", "my"]);
const MIN_WORD = 3;
/** The longest hotel name holds fewer words than this. */
const MAX_WORDS = 16;

type Row = {
  hotel: Hotel;
  name: ReadonlySet<string>;
  /** Every word of the name but "the" and "hotel", so "A to Z" is not Z. */
  full: readonly string[];
  /** Street, town, and the areas and stations close by. */
  place: ReadonlySet<string>;
  rank: number;
};
type HotelIndex = { rows: Row[]; byId: ReadonlyMap<string, Hotel>; brands: readonly string[]; places: ReadonlySet<string> };

let index: HotelIndex | null = null;

const ownWords = (text: string) => new Set(hotelWords(text).filter((word) => !COMMON_WORDS.has(word)));

function readIndex(): HotelIndex {
  if (index) return index;
  const raw = JSON.parse(readFileSync(/* turbopackIgnore: true */ INDEX_FILE, "utf8")) as { hotels?: unknown; brands?: unknown; places?: unknown };
  const rows = (Array.isArray(raw.hotels) ? raw.hotels : []).flatMap((value: unknown): Row[] => {
    if (!Array.isArray(value)) return [];
    const [id, name, where, lat, lng, kind, also] = value as unknown[];
    if (typeof id !== "string" || typeof name !== "string" || typeof where !== "string" || typeof also !== "string") return [];
    if (typeof lat !== "number" || typeof lng !== "number" || !inPubMapBounds(lat, lng)) return [];
    const rank = typeof kind === "number" && kind in KIND_LABELS ? kind : 0;
    const area = [KIND_LABELS[rank], where].filter(Boolean).join(" · ");
    return [{ hotel: { id, name, area, lat, lng }, name: ownWords(name), full: hotelWords(name).filter((word) => word !== "the" && !STAY_WORDS.has(word)), place: new Set(hotelWords(`${where} ${also}`)), rank }];
  });
  if (!rows.length) throw new Error(`${UK_HOTELS_FILE} has no usable hotels`);
  const texts = (value: unknown) => Array.isArray(value) ? value.filter((text): text is string => typeof text === "string") : [];
  const brands = texts(raw.brands);
  const places = new Set([...texts(raw.places), ...LONDON_BOROUGHS.map((borough) => hotelWords(borough).join(" "))]);
  index = { rows, byId: new Map(rows.map(({ hotel }) => [hotel.id, hotel])), brands, places };
  return index;
}

export function hotelById(id: string): Hotel | null {
  return readIndex().byId.get(id) ?? null;
}

/** Hotels for a wider search, which an unread hotel list must never stop. */
export function hotelsBeside(query: string, limit: number): HotelMatches {
  try {
    return searchHotels(query, limit);
  } catch (error) {
    console.error(`[hotel-search] ${UK_HOTELS_FILE} could not be read`, error);
    return NO_HOTEL_MATCHES;
  }
}

/** Every word must match, and one must be in the hotel's own name. Only the last word may be unfinished. */
export function searchHotels(query: string, limit: number): HotelMatches {
  const typed = hotelWords(query).join(" ").replace(NEAR_QUESTION, "");
  const words = [...new Set(typed.split(" "))].filter((word) => word && !COMMON_WORDS.has(word)).slice(0, MAX_WORDS);
  const last = words.at(-1);
  if (!last || limit <= 0 || !(saysHotel(typed) || words.some((word) => word.length >= MIN_WORD))) return NO_HOTEL_MATCHES;
  const { rows, brands, places } = readIndex();
  const asked = saysHotel(typed) || brands.some((brand) => ` ${typed} `.includes(` ${brand} `));
  const has = (held: ReadonlySet<string>, word: string) =>
    held.has(word) || (word === last && word.length >= MIN_WORD && [...held].some((own) => own.startsWith(word)));
  const said = new Set(typed.split(" "));
  // "bromley" and "bromley hotel" want one in Bromley before The Bromley in Blackpool.
  // "The Langham" names a hotel, though Langham is a village.
  const placeTyped = places.has(words.join(" ")) && !typed.startsWith("the ");
  const found = rows.flatMap((row) => {
    const inName = words.filter((word) => has(row.name, word));
    if (!inName.length || !words.every((word) => inName.includes(word) || has(row.place, word))) return [];
    // "The Ritz" is the whole name of The Ritz London, because London only says where it is.
    const whole = [...row.name].every((word) => words.includes(word) || row.place.has(word)) && words.every((word) => row.name.has(word) || row.place.has(word));
    return [{ row, there: placeTyped && words.every((word) => row.place.has(word)), whole, spare: row.full.filter((word) => !said.has(word)).length, misses: words.length - inName.length }];
  });
  found.sort((a, b) => Number(b.there) - Number(a.there) || a.misses - b.misses || Number(b.whole) - Number(a.whole) || a.spare - b.spare || a.row.rank - b.row.rank
    || Number(b.row.place.has("london")) - Number(a.row.place.has("london"))
    || a.row.hotel.name.localeCompare(b.row.hotel.name, "en-GB") || a.row.hotel.area.localeCompare(b.row.hotel.area, "en-GB"));
  // "Soho" is the whole name of The Soho Hotel, but it asks about the area. So does "Balmoral", whose hotels still show.
  const [first] = found;
  const named = Boolean(!places.has(typed) && first?.whole && words.some((word) => !first.row.place.has(word)));
  return { hotels: found.slice(0, limit).map(({ row }) => row.hotel), asked, named, chainOnly: brands.includes(typed) };
}
