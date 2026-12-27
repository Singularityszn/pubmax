/**
 * Who owns a menu page, and is the pub a harvester matched that owner?
 *
 * A pub's own website is stated in two places we already hold: the OSM
 * `website` tag and the Google Places `websiteUri`. Both are placed by the OSM
 * point of that pub. A menu page whose owner sits more than
 * MENU_OWNER_MAX_METRES from the matched pub is another pub's menu, however well
 * the names agree: the Golden Lion in Dean Street once wore the St James's Golden
 * Lion's whole menu because the two share a name. A nearer owner that
 * lib/reviewedSeparatePubs.mjs separates from the pub is another pub too.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { areReviewedSeparatePubs } from "../../lib/reviewedSeparatePubs.mjs";
import { UK_BASE_JOINED_IDS_FILE } from "../../lib/venueAliasesFile.mjs";
import { haversineMeters } from "./geo.mjs";
import { stableVenueIdFromKey } from "./venueCanonicalization.mjs";

export const MENU_OWNER_MAX_METRES = 150;

const OSM_PUBS_PATH = join("data", "osm", "uk", "uk_osm_pubs.json");
const PLACES_PATH = join("data", "places_enrichment.json");
const OSM_TYPE_BY_PREFIX = { n: "node", w: "way", r: "relation" };

/** Host and path of a pub page, without `www.`, query, a trailing `/menu`, `/drinks` or slash. */
export function menuPageKey(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const path = parsed.pathname
      .toLowerCase()
      .replace(/\/+$/, "")
      .replace(/\/(?:menu|drinks)$/, "");
    return `${host}${path}`;
  } catch {
    return null;
  }
}

/** The point a `name|address|lat|lng` venue key carries. */
export function venueKeyPoint(venueKey) {
  const parts = String(venueKey ?? "").split("|");
  const lat = Number(parts.at(-2));
  const lng = Number(parts.at(-1));
  return parts.length >= 4 && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

function osmIdFromPlacesVenueId(venueId) {
  const match = /^venue-osm-([nwr])(\d+)$/.exec(String(venueId ?? ""));
  return match ? `${OSM_TYPE_BY_PREFIX[match[1]]}/${match[2]}` : null;
}

/**
 * Page key → the pubs that state that page as their own website.
 * `osmPubs` rows carry `osmId`, `name`, `lat`, `lng`, `website`; `placesVenues`
 * rows carry a `venue-osm-…` `venueId` and `websiteUri.value`. `joinedIds` names
 * the curated venue that owns an OSM pub, by short ref (`w279533213`).
 */
export function buildMenuPageOwners({ osmPubs, placesVenues = [], joinedIds = {} }) {
  const owners = new Map();
  const byOsmId = new Map();
  const add = (url, pub, source) => {
    const key = url ? menuPageKey(url) : null;
    if (!key || !Number.isFinite(pub.lat) || !Number.isFinite(pub.lng)) return;
    const list = owners.get(key) ?? [];
    if (!list.some((o) => o.osmId === pub.osmId)) {
      list.push({ osmId: pub.osmId, name: pub.name, lat: pub.lat, lng: pub.lng, venueId: joinedIds[`${pub.osmId[0]}${pub.osmId.split("/")[1]}`], source });
    }
    owners.set(key, list);
  };
  for (const pub of osmPubs) {
    byOsmId.set(pub.osmId, pub);
    add(pub.website, pub, "osm");
  }
  for (const venue of placesVenues) {
    const pub = byOsmId.get(osmIdFromPlacesVenueId(venue.venueId));
    if (pub) add(venue.websiteUri?.value, pub, "google-places");
  }
  return owners;
}

/** Reads both owner sources from the repo root. Missing OSM pubs is an error: no owner, no check. */
export function readMenuPageOwners(root) {
  const osmPath = join(root, OSM_PUBS_PATH);
  if (!existsSync(osmPath)) {
    throw new Error(`${OSM_PUBS_PATH} is missing, so no menu page owner can be checked`);
  }
  const osmPubs = JSON.parse(readFileSync(osmPath, "utf8")).pubs ?? [];
  const placesPath = join(root, PLACES_PATH);
  const placesVenues = existsSync(placesPath)
    ? (JSON.parse(readFileSync(placesPath, "utf8")).venues ?? [])
    : [];
  const joinedPath = join(root, UK_BASE_JOINED_IDS_FILE);
  const joinedIds = existsSync(joinedPath) ? JSON.parse(readFileSync(joinedPath, "utf8")).joined : {};
  return buildMenuPageOwners({ osmPubs, placesVenues, joinedIds });
}

/**
 * `same-pub` when an owner of the page is within the limit of the venue,
 * `other-pub` when every owner is further or a review found it to be a separate
 * pub, `owner-unknown` when no pub states the page (or the key carries no point).
 */
export function menuOwnerVerdict(pageUrl, venueKey, owners) {
  const key = pageUrl ? menuPageKey(pageUrl) : null;
  const list = key ? owners.get(key) : undefined;
  const point = venueKeyPoint(venueKey);
  if (!list?.length || !point) return { verdict: "owner-unknown" };
  const venueId = stableVenueIdFromKey(venueKey);
  const place = { ...point, address: venueKey.split("|").at(-3) };
  // A pair names one OSM pub and one curated venue, so it is asked both ways round.
  const separate = (owner) =>
    areReviewedSeparatePubs(owner, venueId) || areReviewedSeparatePubs(place, owner.venueId);
  const ranked = list
    .map((owner) => {
      const metres = haversineMeters(point.lat, point.lng, owner.lat, owner.lng);
      return { owner, metres, same: metres <= MENU_OWNER_MAX_METRES && !separate(owner) };
    })
    .sort((a, b) => Number(b.same) - Number(a.same) || a.metres - b.metres);
  const { owner, metres, same } = ranked[0];
  return { verdict: same ? "same-pub" : "other-pub", owner, metres: Math.round(metres) };
}
