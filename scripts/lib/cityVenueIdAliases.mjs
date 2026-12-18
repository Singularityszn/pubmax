// The superseded city venue ids, and the current id each one now names.
//
// A city venue id is a hash of the pub's name, address and 5-dp point
// (lib/cityVenueId.mjs), so an OSM edit that fills in an address or nudges a
// node gives the SAME pub a new id. Pint drops, saved lists and crawl stories
// store the id they were written under, so every pack refresh records each
// superseded id here and lib/venueAliases.ts resolves it at read time. A pub
// that left OSM with no successor is recorded as RETIRED, with its name, area
// and last point, so a reference to it still names that pub. Nothing is ever
// dropped from this file: an id somebody stored stays resolvable.

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { cityVenueIdForPub } from "../../lib/cityVenueId.mjs";
import { CITY_VENUE_ALIASES_FILE } from "../../lib/venueAliasesFile.mjs";
import {
  haversineMeters,
  namesLikelySamePub,
  normalizeVenueIdentityName,
} from "./venueCanonicalization.mjs";

// A pub re-mapped as a different OSM object (a node redrawn as its building's
// way) is the same pub only this close and under the same name. The same
// radius fetch_city_osm_pubs.mjs uses to collapse two objects of one pub.
const SUCCESSOR_METERS = 30;

// The note every written alias file carries, describing how its ids are kept.
const CITY_VENUE_ALIASES_NOTE =
  "A city venue id hashes the pub's name, address and point, so an OSM edit can give the same pub a new id. " +
  "Each refresh maps a superseded id to the pub's current id via the same OSM object, the same name within 30 m, " +
  "or an exact reviewed duplicate. A pub under `retired` left OSM with no successor, and saved references still name it.";

// The Regal, Cambridge, reviewed by hand: node/13142721772 sits 3.5 m from
// way/1204234283, which carries the street address and the operator site
// (CAMRA and Cambridge Council list one pub). Each side binds only under its
// exact OSM id AND venue id, so a renamed, moved or missing object leaves the
// pack as OSM has it.
const REGAL = Object.freeze({
  node: { osmId: "node/13142721772", venueId: "venue-cam-6exznj" },
  way: { osmId: "way/1204234283", venueId: "venue-cam-hhzz51" },
});

function venueIdOf(cityId, pub) {
  return cityVenueIdForPub(cityId, {
    name: String(pub.name ?? "").trim(),
    address: pub.address,
    lat: Number(pub.lat),
    lng: Number(pub.lng),
  });
}

// The city and OSM id are checked first, so no other record is hashed.
function isExactly(cityId, pub, ref) {
  return cityId === "cambridge" && String(pub.osmId) === ref.osmId && venueIdOf(cityId, pub) === ref.venueId;
}

/**
 * Whether `pub` is The Regal's reviewed redundant node and `pubs` holds its
 * retained way, both exactly as reviewed.
 *
 * @param {string} cityId
 * @param {Record<string, any>} pub
 * @param {Array<Record<string, any>>} pubs
 */
export function isReviewedRedundantCityPub(cityId, pub, pubs) {
  return isExactly(cityId, pub, REGAL.node) && pubs.some((other) => isExactly(cityId, other, REGAL.way));
}

// The Plough, Harborne, reviewed by hand: the parallel discovery of 21 High
// Street, B17 9NT (CAMRA, at its postcode centroid) is the pub OSM maps as
// way/338763651, whose operator contact page gives that address. The discovery
// hides, and its id names the OSM pub, only while every reviewed id matches.
const PLOUGH_HARBORNE = Object.freeze({
  cityId: "birmingham",
  discoveryId: "venue-bhm-lt0ydp",
  owner: { osmId: "way/338763651", venueId: "venue-bhm-m922xj" },
});

/**
 * The reviewed duplicate discoveries a city build serves, each with the id of
 * the OSM pub it duplicates. A pair binds only in its city, with the discovery
 * record under its reviewed id and hash, the OSM object under its reviewed id
 * and hash, and both ids among `servedIds`, the ids the build serves after its
 * normal filtering.
 *
 * @param {string} cityId
 * @param {Array<Record<string, any>>} osmPubs
 * @param {Array<Record<string, any>>} discoveries
 * @param {Set<string>} servedIds
 * @returns {Map<string, string>}
 */
export function reviewedDuplicateCityVenueIds(cityId, osmPubs, discoveries, servedIds) {
  const { discoveryId, owner } = PLOUGH_HARBORNE;
  if (cityId !== PLOUGH_HARBORNE.cityId || !servedIds.has(discoveryId) || !servedIds.has(owner.venueId)) {
    return new Map();
  }
  const discovered = discoveries.some(
    (venue) => String(venue.id) === discoveryId && venueIdOf(cityId, venue) === discoveryId,
  );
  const mapped = osmPubs.some(
    (pub) => String(pub.osmId) === owner.osmId && venueIdOf(cityId, pub) === owner.venueId,
  );
  return discovered && mapped ? new Map([[discoveryId, owner.venueId]]) : new Map();
}

// Whether two alias maps hold the same pairs, whatever their key order.
function sameAliases(held, next) {
  const keys = Object.keys(held);
  return (
    keys.length === Object.keys(next).length &&
    keys.every((from) => Object.hasOwn(next, from) && next[from] === held[from])
  );
}

/**
 * Keep the reviewed duplicate's alias in the committed alias file. A bound
 * pair records it, and any alias that named the discovery is re-pointed at the
 * OSM pub, so no reader follows a chain. A discovery served again without a
 * bound pair drops it, even while its OSM pub id is served too, so the alias
 * never hides a live pub. Otherwise the alias stays, so ids saved before the
 * discovery disappeared still resolve, and a pack refresh re-points it along
 * any later succession. Every other alias is kept, and the file is rewritten
 * only when its aliases change.
 *
 * @param {string} root repo root
 * @param {string} cityId
 * @param {Map<string, string>} routed from reviewedDuplicateCityVenueIds
 * @param {Set<string>} servedIds the ids the build serves
 * @returns {Promise<boolean>} whether the file was rewritten
 */
export async function recordReviewedDuplicateCityVenueIdAliases(root, cityId, routed, servedIds) {
  const { discoveryId, owner } = PLOUGH_HARBORNE;
  if (cityId !== PLOUGH_HARBORNE.cityId) return false;
  const bound = routed.get(discoveryId) === owner.venueId;
  if (!bound && !servedIds.has(discoveryId)) return false;
  const file = path.join(root, CITY_VENUE_ALIASES_FILE);
  const doc = JSON.parse(await readFile(file, "utf8"));
  const held = doc.aliases ?? {};
  let aliases;
  if (bound) {
    aliases = mergeCityVenueIdAliases(held, [{ from: discoveryId, to: owner.venueId }]);
  } else {
    aliases = { ...held };
    delete aliases[discoveryId];
  }
  if (sameAliases(held, aliases)) return false;
  const sorted = Object.fromEntries(Object.entries(aliases).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(
    file,
    `${JSON.stringify({ ...doc, aliasCount: Object.keys(sorted).length, aliases: sorted }, null, 2)}\n`,
  );
  return true;
}

function sameName(a, b) {
  const left = normalizeVenueIdentityName(a);
  const right = normalizeVenueIdentityName(b);
  if (!left || !right) return false;
  return namesLikelySamePub(left, right) || left.startsWith(right) || right.startsWith(left);
}

/**
 * Every pub of the previous pack whose id the next pack no longer serves, with
 * the id the same pub carries now, or null when it has none. The same pub is
 * the same OSM object, or, when OSM redrew it as a new object, the nearest pub
 * under its name within `successorMeters`. A pub with neither left OSM.
 *
 * @param {(pub: Record<string, any>) => string} idOf
 * @param {Array<Record<string, any>>} previousPubs
 * @param {Array<Record<string, any>>} nextPubs
 * @param {number} successorMeters
 * @returns {Array<{ pub: Record<string, any>, from: string, to: string | null }>}
 */
export function venueIdDepartures(idOf, previousPubs, nextPubs, successorMeters) {
  const nextIds = new Set(nextPubs.map(idOf));
  const previousIds = new Set(previousPubs.map(idOf));
  const nextByOsmId = new Map(nextPubs.map((pub) => [String(pub.osmId), pub]));
  // A redrawn object can only have become a pub the previous pack did not hold.
  const arrivals = nextPubs.filter((pub) => !previousIds.has(idOf(pub)));

  const departed = [];
  for (const pub of previousPubs) {
    const from = idOf(pub);
    if (!from || nextIds.has(from)) continue;
    let successor = nextByOsmId.get(String(pub.osmId)) ?? null;
    if (!successor) {
      let nearest = Number.POSITIVE_INFINITY;
      for (const candidate of arrivals) {
        const metres = haversineMeters(pub.lat, pub.lng, candidate.lat, candidate.lng);
        if (metres <= successorMeters && metres < nearest && sameName(pub.name, candidate.name)) {
          nearest = metres;
          successor = candidate;
        }
      }
    }
    const to = successor ? idOf(successor) : null;
    if (to !== from) departed.push({ pub, from, to });
  }
  return departed;
}

function departures(cityId, previousPubs, nextPubs) {
  const departed = venueIdDepartures((pub) => venueIdOf(cityId, pub), previousPubs, nextPubs, SUCCESSOR_METERS);
  // The Regal's node, dropped as redundant, names the way it duplicated, even
  // when another pub under a similar name arrived close by.
  const routed =
    previousPubs.some((pub) => isReviewedRedundantCityPub(cityId, pub, previousPubs)) &&
    nextPubs.some((pub) => isExactly(cityId, pub, REGAL.way)) &&
    !nextPubs.some((pub) => String(pub.osmId) === REGAL.node.osmId);
  return departed.map((departure) =>
    routed && departure.from === REGAL.node.venueId ? { ...departure, to: REGAL.way.venueId } : departure,
  );
}

/**
 * Every pub of the previous pack whose id the next pack no longer serves, with
 * the id the same pub carries now.
 *
 * @returns {Array<{ from: string, to: string }>}
 */
export function supersededCityVenueIds(cityId, previousPubs, nextPubs) {
  return departures(cityId, previousPubs, nextPubs).flatMap(({ from, to }) =>
    to ? [{ from, to }] : [],
  );
}

/**
 * Every pub of the previous pack that left OSM with no successor, as the record
 * a reference to it is still answered with: its name, its area as the pack
 * labels it, and its last point.
 *
 * @param {{ id: string, displayName: string }} city
 * @returns {Array<{ id: string, name: string, area: string, lat: number, lng: number }>}
 */
export function retiredCityVenues(city, previousPubs, nextPubs) {
  return departures(city.id, previousPubs, nextPubs).flatMap(({ pub, from, to }) =>
    to
      ? []
      : [
          {
            id: from,
            name: String(pub.name ?? "").trim(),
            area: String(pub.locality ?? "").trim() || city.displayName,
            lat: Number(pub.lat),
            lng: Number(pub.lng),
          },
        ],
  );
}

/**
 * Fold newly retired pubs into the retired records. A retired id the next pack
 * serves again is live and leaves the records.
 *
 * @param {Record<string, { name: string, area: string, lat: number, lng: number }>} retired
 * @param {Array<{ id: string, name: string, area: string, lat: number, lng: number }>} departed
 * @param {Set<string>} liveIds
 */
export function mergeRetiredCityVenues(retired, departed, liveIds) {
  const merged = { ...retired };
  for (const { id, ...record } of departed) merged[id] = record;
  for (const id of Object.keys(merged)) {
    if (liveIds.has(id)) delete merged[id];
  }
  return Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * Fold new supersessions into the alias map. An alias whose target is itself
 * superseded is re-pointed, so a reader never follows a chain.
 *
 * @param {Record<string, string>} aliases
 * @param {Array<{ from: string, to: string }>} superseded
 * @returns {Record<string, string>}
 */
export function mergeCityVenueIdAliases(aliases, superseded) {
  const successorOf = new Map(superseded.map(({ from, to }) => [from, to]));
  const merged = {};
  for (const [from, to] of Object.entries(aliases)) {
    merged[from] = successorOf.get(to) ?? to;
  }
  for (const { from, to } of superseded) merged[from] = to;
  for (const [from, to] of Object.entries(merged)) {
    if (from === to) delete merged[from];
  }
  return Object.fromEntries(Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * Record the ids a city pack refresh superseded, and the pubs it retired, in
 * the committed alias file.
 *
 * @param {string} root repo root
 * @param {{ id: string, displayName: string }} city
 * @param {Array<Record<string, any>>} previousPubs
 * @param {Array<Record<string, any>>} nextPubs
 * @returns {Promise<{ superseded: Array<{ from: string, to: string }>, retired: Array<{ id: string }> }>}
 */
export async function recordCityVenueIdAliases(root, city, previousPubs, nextPubs) {
  const superseded = supersededCityVenueIds(city.id, previousPubs, nextPubs);
  const retired = retiredCityVenues(city, previousPubs, nextPubs);
  const liveIds = new Set(nextPubs.map((pub) => venueIdOf(city.id, pub)));
  const file = path.join(root, CITY_VENUE_ALIASES_FILE);
  const doc = JSON.parse(await readFile(file, "utf8"));
  const heldRetired = doc.retired ?? {};
  // The Regal's node back in the pack serves its own id again, so its alias
  // would hide a live pub.
  const heldAliases = doc.aliases ?? {};
  const revived =
    city.id === "cambridge" &&
    liveIds.has(REGAL.node.venueId) &&
    Object.hasOwn(heldAliases, REGAL.node.venueId);
  if (
    superseded.length === 0 &&
    !revived &&
    retired.length === 0 &&
    !Object.keys(heldRetired).some((id) => liveIds.has(id))
  ) {
    return { superseded, retired };
  }
  const aliases = mergeCityVenueIdAliases(heldAliases, superseded);
  if (revived) delete aliases[REGAL.node.venueId];
  await writeFile(
    file,
    `${JSON.stringify(
      {
        ...doc,
        note: CITY_VENUE_ALIASES_NOTE,
        aliasCount: Object.keys(aliases).length,
        aliases,
        retired: mergeRetiredCityVenues(heldRetired, retired, liveIds),
      },
      null,
      2,
    )}\n`,
  );
  return { superseded, retired };
}
