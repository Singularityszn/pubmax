// The names the map may print over a view, cut into small cells.
//
// The chooser's index (ukPlaceIndex.mjs) answers "where is the town I typed".
// This answers the reverse, "what is this place called", so each name also says
// how far it reaches. Input is data/osm/uk/uk_place_nodes.json.

import { haversineKm } from "./geo.mjs";

/** The client reads the cell under the view: lib/localPlaceNames.ts. */
const CELL_DEGREES = 0.5;

/** Kilometres a place reaches from its own point: [least, unknown population, most]. */
const REACH_KM = { city: [3, 4, 16], town: [2, 2.5, 4], village: [1.2, 1.2, 1.2], suburb: [1.2, 1.2, 1.2] };
/** A place inside a bigger one: Gateshead beside Newcastle, Westminster in London. */
const INSIDE_REACH_KM = 2.5;
/** Only a city this big shows its own areas. In a smaller town the town's name is the useful one. */
const BIG_CITY_PEOPLE = 150_000;
const AREA_REACH_KM = 1;
/** This is a pub map: a village or a suburb with no pub near it never needs a name. */
const PUB_NEAR_KM = 1.5;
/** A town may name a wide view, so the cells around it carry it too. */
const TOWN_PAD_KM = 25;

/** A label for the middle of any city. The city's own name says more. */
const NOT_A_NAME = /^(city|town) cent(re|er)$/i;

const KIND_RANK = { city: 0, town: 1, village: 2, suburb: 3 };

function reachKm(kind, people) {
  const [least, unknown, most] = REACH_KM[kind];
  const reach = people ? 0.012 * Math.sqrt(people) : unknown;
  return Math.round(Math.min(most, Math.max(least, reach)) * 10) / 10;
}

/** Answers whether a pub stands within PUB_NEAR_KM of a point. */
function pubsNear(pubs) {
  const key = (lat, lng) => `${Math.floor(lat * 50)}_${Math.floor(lng * 25)}`;
  const grid = Map.groupBy(pubs, ({ lat, lng }) => key(lat, lng));
  return (lat, lng) => {
    for (const dLat of [-0.02, 0, 0.02]) for (const dLng of [-0.04, 0, 0.04]) {
      const held = grid.get(key(lat + dLat, lng + dLng));
      if (held?.some((pub) => haversineKm(lat, lng, pub.lat, pub.lng) <= PUB_NEAR_KM)) return true;
    }
    return false;
  };
}

function settle(rows, hasPub) {
  const places = rows
    .filter(([, lat, lng, kind]) => kind === "city" || kind === "town" || hasPub(lat, lng))
    .map(([name, lat, lng, kind, people = 0]) => ({ name, lat, lng, kind, people, reach: reachKm(kind, people) }))
    .sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind] || b.people - a.people ||
      a.name.localeCompare(b.name, "en-GB") || a.lat - b.lat || a.lng - b.lng);
  const towns = [];
  const kept = [];
  for (const place of places) {
    const parents = towns.filter((town) => haversineKm(town.lat, town.lng, place.lat, place.lng) <= town.reach);
    if (place.kind === "suburb" && parents.length > 0) {
      if (NOT_A_NAME.test(place.name)) continue;
      if (parents.some((town) => town.people >= BIG_CITY_PEOPLE)) kept.push({ ...place, reach: AREA_REACH_KM, area: true });
      continue;
    }
    const settled = parents.length > 0 ? { ...place, reach: Math.min(place.reach, INSIDE_REACH_KM) } : place;
    kept.push(settled);
    if (place.kind === "city" || place.kind === "town") towns.push(settled);
  }
  return kept;
}

/**
 * One entry per cell: `[name, lat, lng, reach in km]`, and a trailing 1 for an
 * area of a big city. A cell carries every name that can claim a point in it,
 * so a view needs one cell.
 * @param {[string, number, number, string, number?][]} rows
 * @param {{ lat: number, lng: number }[]} pubs
 */
export function buildUkPlaceNameCells(rows, pubs) {
  const cells = new Map();
  for (const { name, lat, lng, kind, reach, area } of settle(rows, pubsNear(pubs))) {
    const pad = kind === "city" || kind === "town" ? Math.max(TOWN_PAD_KM, reach) : reach + 2;
    const padLat = pad / 111;
    const padLng = pad / (111 * Math.cos((lat * Math.PI) / 180));
    const row = [name, Number(lat.toFixed(3)), Number(lng.toFixed(3)), reach];
    if (area) row.push(1);
    const index = (degrees) => Math.floor(degrees / CELL_DEGREES);
    for (let south = index(lat - padLat); south <= index(lat + padLat); south += 1) {
      for (let west = index(lng - padLng); west <= index(lng + padLng); west += 1) {
        const id = `${south * CELL_DEGREES}_${west * CELL_DEGREES}`;
        const cell = cells.get(id);
        if (cell) cell.push(row);
        else cells.set(id, [row]);
      }
    }
  }
  return new Map([...cells].sort(([a], [b]) => a.localeCompare(b)).map(([id, cell]) => [
    id, cell.sort((a, b) => a[0].localeCompare(b[0], "en-GB") || a[1] - b[1] || a[2] - b[2]),
  ]));
}
