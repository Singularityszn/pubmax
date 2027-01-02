// Turn OpenStreetMap hotels into the rows that hotel search reads.
// Pure. scripts/fetch_uk_hotels.mjs supplies the data.

import { haversineMeters } from "../../lib/greatCircle.mjs";
import { hotelWords } from "../../lib/hotelWords.mjs";
import { inPubMapBounds } from "../../lib/pubMapBounds.mjs";
import { displayUkPlaceName, isPublishableUkPlaceName } from "../../lib/ukPlaceName.mjs";

export const HOTEL_KINDS = ["hotel", "hostel", "motel", "guest_house"];
/** A name of these words alone names no hotel. */
const KIND_WORDS = new Set(["hotel", "hotels", "hostel", "motel", "guest", "guesthouse", "house", "the", "b", "bb", "bandb", "and", "bed", "breakfast", "rooms", "accommodation"]);
/** The pub search already holds these. */
const OTHER_AMENITIES = /\b(?:pub|bar|social_facility)\b/;
/**
 * OpenStreetMap files a shelter, a care unit and a backpackers' hostel under one tag. Printing where vulnerable people
 * live can hurt them, so a hostel needs proof that it sells beds to travellers. A hostel with no proof stays out.
 */
const TRAVELLER_HOSTEL = new RegExp(["backpack", "\\bbunk", "youth hostel", "\\bs?yha\\b", "hostell?ing ?(?:international|scotland|ni\\b)", "\\ban ?[oó]ige\\b", "gatliff",
  "independent-?hostels", "hostelworld", "\\bgenerator\\b", "safestay", "wombat", "\\bclink", "\\bastor\\b", "st-? ?christopher'?s (?:inn|village)", "st-christophers\\.co",
  "meininger", "palmers ?lodge", "kabannas"].join("|"), "iu");
const NOT_FOR_VISITORS = new RegExp(["homeless", "salvation ?army", "church army", "\\bmungo", "simon community", "supported (?:housing|living)", "\\bhousing\\b", "housingcompany",
  "asylum", "women'?s (?:refuge|hostel)", "\\bfoyer\\b", "care (?:home|centre)", "nursing", "\\brehab", "hospice", "hscni", "m(?:a)?cdonald house charit", "ronald mcdonald", "missionaries of",
  "residential (?:home|care|hotel)", "under construction", "off campus",
  "boarding kennels", "cattery", "\\bstudent (?:accommodation|castle|residence|court|lets)", "destiny student", "staff (?:hostel|only)", "only for staff"].join("|"), "iu");
/** Rows read by hand on 2 Jan 2027. They do not take visitors, and nothing in their map record says so. */
const READ_BY_HAND = new Set(["r6357790", "n307734788", "n6697372862", "n9821948317", "n1331068542", "w149278104", "n5271175070", "w93720577", "w542374703", "n5213931266"]);
const CLOSED_NOTE = /^\s*(?:now )?closed\b|\b(?:closed down|permanently closed)\b/i;
const DIRECTION = /^(?:north|south|east|west|upper|lower) /;
const CLOSED = /\b(?:closed|former|demolished|derelict)\b/i;
/** People name a hotel by the area or station beside it. */
const NEAR_METRES = 900;
const TOWN_METRES = 12_000;
const SAME_HOTEL_METRES = 250;
const CITY_METRES = 16_000;
const BRAND_MIN_HOTELS = 8;
/** A brewery with rooms, and a part of London. Neither word alone asks for a hotel. */
const NOT_ONLY_HOTELS = new Set(["greene king", "hampton"]);
const CELL = 0.1;

function grid(points) {
  const cells = new Map();
  for (const point of points) {
    const key = `${Math.floor(point.lat / CELL)}_${Math.floor(point.lng / CELL)}`;
    const cell = cells.get(key);
    if (cell) cell.push(point);
    else cells.set(key, [point]);
  }
  return ({ lat, lng }, metres) => {
    const found = [];
    const reach = Math.ceil(metres / 5_500);
    for (let y = -reach; y <= reach; y += 1) for (let x = -reach; x <= reach; x += 1) {
      for (const point of cells.get(`${Math.floor(lat / CELL) + y}_${Math.floor(lng / CELL) + x}`) ?? []) {
        const away = haversineMeters(lat, lng, point.lat, point.lng);
        if (away <= metres) found.push({ point, away });
      }
    }
    return found.sort((a, b) => a.away - b.away).map(({ point }) => point);
  };
}

/** @param {Record<string, string>} tags */
function takesVisitors(tags) {
  const said = [tags.name, tags["name:en"], tags.alt_name, tags.brand, tags.operator, tags.network, tags.website, tags["contact:website"], tags.url, tags.description, tags.note].filter(Boolean).join(" \n ");
  if (NOT_FOR_VISITORS.test(said) || CLOSED_NOTE.test(tags.note ?? "") || tags.disused === "yes" || tags.abandoned === "yes" || tags.social_facility) return false;
  return tags.tourism !== "hostel" || TRAVELLER_HOSTEL.test(said);
}

/** "Travelodge" with the branch "London Covent Garden" is "Travelodge London Covent Garden". */
function hotelName(tags) {
  const name = displayUkPlaceName(tags["name:en"] ?? tags.name);
  const branch = String(tags.branch ?? "").trim();
  if (!branch || !isPublishableUkPlaceName(branch)) return name;
  const held = new Set(hotelWords(name));
  return hotelWords(branch).some((word) => held.has(word)) ? name : `${name} ${branch}`;
}

/**
 * @param {readonly any[]} elements
 * @param {readonly { name: string; lat: number; lng: number; kind: string }[]} places
 */
export function ukHotelRows(elements, places) {
  const cities = grid(places.filter(({ kind }) => kind === "city"));
  const towns = grid(places.filter(({ kind }) => kind === "city" || kind === "town"));
  const close = grid(places);
  const kept = [];
  for (const { type, id, tags = {}, ...at } of elements) {
    const lat = at.lat ?? at.center?.lat;
    const lng = at.lon ?? at.center?.lon;
    if (!HOTEL_KINDS.includes(tags.tourism) || OTHER_AMENITIES.test(tags.amenity ?? "") || CLOSED.test(tags.name ?? "") || READ_BY_HAND.has(`${type[0]}${id}`) || !takesVisitors(tags)) continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !inPubMapBounds(lat, lng)) continue;
    const name = hotelName(tags);
    if (!isPublishableUkPlaceName(name) || hotelWords(name).every((word) => KIND_WORDS.has(word))) continue;
    const point = { lat: Number(lat.toFixed(5)), lng: Number(lng.toFixed(5)) };
    const near = close(point, NEAR_METRES);
    const nearestTown = towns(point, TOWN_METRES)[0]?.name;
    const town = tags["addr:city"] ?? tags["addr:town"] ?? tags["addr:village"] ?? near.find(({ kind }) => kind !== "station")?.name ?? nearestTown;
    const where = [...new Set([tags["addr:street"], town].filter((part) => part && isPublishableUkPlaceName(part)).map(displayUkPlaceName))].join(", ");
    // Words the name already holds add nothing, but a place word stays: "Soho" asks about the area, not The Soho Hotel.
    const named = new Set(hotelWords(name));
    const labels = [tags.alt_name, tags.old_name, tags.short_name, tags.name, tags.branch, tags.brand].filter(Boolean).flatMap(hotelWords);
    const around = [tags["addr:suburb"], tags["addr:postcode"]?.split(" ")[0], nearestTown,
      ...[...near, ...cities(point, CITY_METRES)].map((place) => place.name)].filter(Boolean).flatMap(hotelWords);
    const shown = new Set(hotelWords(where));
    const also = [...new Set([...labels.filter((word) => !named.has(word)), ...around])].filter((word) => !shown.has(word)).join(" ");
    kept.push({ ref: `${type[0]}${id}`, name, where, ...point, kind: HOTEL_KINDS.indexOf(tags.tourism), also, brand: tags.brand });
  }
  // A building and the point inside it are one hotel. The building's outline has the better middle.
  const order = { r: 0, w: 1, n: 2 };
  kept.sort((a, b) => order[a.ref[0]] - order[b.ref[0]] || a.ref.localeCompare(b.ref, "en", { numeric: true }));
  const byName = Map.groupBy(kept, ({ name }) => hotelWords(name).join(" "));
  const rows = [...byName.values()].flatMap((same) => same.filter((hotel, index) =>
    !same.slice(0, index).some((other) => haversineMeters(hotel.lat, hotel.lng, other.lat, other.lng) < SAME_HOTEL_METRES)));
  const brands = [...Map.groupBy(rows.filter(({ brand }) => brand), ({ brand }) => hotelWords(brand).join(" "))]
    .filter(([brand, hotels]) => hotels.length >= BRAND_MIN_HOTELS && !NOT_ONLY_HOTELS.has(brand)).map(([brand]) => brand).sort();
  return {
    brands,
    // A hotel never leads on a place name. People say Norwood for South, Upper and West Norwood.
    places: [...new Set(places.filter(({ kind }) => kind !== "station").map(({ name }) => hotelWords(name).join(" "))
      .flatMap((name) => [name, name.replace(DIRECTION, "")]))].filter(Boolean).sort(),
    hotels: rows.sort((a, b) => a.name.localeCompare(b.name, "en-GB") || a.lat - b.lat || a.lng - b.lng)
      .map(({ ref, name, where, lat, lng, kind, also }) => [ref, name, where, lat, lng, kind, also]),
  };
}
