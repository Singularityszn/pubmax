import type { Route } from "next";

export type Hotel = { id: string; name: string; area: string; lat: number; lng: number };

/** The Near page, with every walk measured from the hotel's door. */
export function nearHotelHref(id: string): Route {
  return `/near?${new URLSearchParams({ mode: "pint", hotel: id })}` as Route;
}

/** A word that asks for somewhere to stay. "Inn" is missing because a pub is an inn. */
export const STAY_WORDS: ReadonlySet<string> = new Set(["hotel", "hotels", "hostel", "hostels", "motel", "guesthouse"]);
/** Three villages are called Hilton, but the word asks for the chain. */
export const saysHotel = (text: string) => text.toLowerCase().split(/[^a-z]+/).some((word) => STAY_WORDS.has(word) || word === "hilton");

export const CHAIN_ONLY_COPY = "Add the town or street to find your hotel.";

/** What the server answers for a typed name. lib/hotelSearch.server.ts decides it. */
export type HotelMatches = {
  hotels: Hotel[];
  /** The visitor says hotel, or names a chain. */
  asked: boolean;
  /** They typed one hotel's whole name, such as "the savoy". A station or town can share it. */
  named: boolean;
  /** Only a chain's name, which fits too many hotels to choose from. */
  chainOnly: boolean;
};
export const NO_HOTEL_MATCHES: HotelMatches = { hotels: [], asked: false, named: false, chainOnly: false };

export function isHotel(value: unknown): value is Hotel {
  const hotel = value as Partial<Hotel> | null | undefined;
  return typeof hotel?.id === "string" && typeof hotel.name === "string" && typeof hotel.area === "string"
    && Number.isFinite(hotel.lat) && Number.isFinite(hotel.lng);
}

export function readHotelMatches(body: unknown): HotelMatches {
  const { hotels, asked, named, chainOnly } = (body ?? {}) as Partial<HotelMatches>;
  const rows = Array.isArray(hotels) ? hotels.filter(isHotel) : [];
  return rows.length ? { hotels: rows, asked: asked === true, named: named === true, chainOnly: chainOnly === true } : NO_HOTEL_MATCHES;
}
