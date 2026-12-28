import {
  haversineMeters,
  namesLikelySamePub,
  normalizeVenueIdentityName,
} from "./venueCanonicalization.mjs";
import { reviewedOsmTwins } from "./ukBaseOsmTwins.mjs";

// A pub OSM redrew as a new object is the same pub only this close and under
// the same name: the radius scripts/fetch_city_osm_pubs.mjs collapses two
// objects of one pub at.
export const REDRAWN_PUB_METERS = 30;

/**
 * The base pub a harvested row's pub was redrawn as. A row is keyed by the OSM
 * object it was read against, and when OSM redraws that pub as a new object
 * the old ref leaves the base layer, so the row follows the same pub to its
 * new object: the same name within REDRAWN_PUB_METERS of the row's own point.
 * Null when the pub left OSM altogether.
 */
export function redrawnBasePub(row, pubs) {
  const name = normalizeVenueIdentityName(row.name);
  const lat = Number(row.lat);
  const lng = Number(row.lng);
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  let best = null;
  let bestMetres = Number.POSITIVE_INFINITY;
  // A degree of latitude spans over 110 km. Reject only impossible matches
  // before the exact distance and name checks, including at the 30 m boundary.
  const latitudeSpan = REDRAWN_PUB_METERS / 110_000;
  for (const pub of pubs) {
    if (Math.abs(lat - pub.lat) > latitudeSpan) continue;
    const metres = haversineMeters(lat, lng, pub.lat, pub.lng);
    if (metres > REDRAWN_PUB_METERS || metres >= bestMetres) continue;
    if (!namesLikelySamePub(name, normalizeVenueIdentityName(pub.name))) continue;
    best = pub;
    bestMetres = metres;
  }
  return best;
}

export function ukBaseVenueId(osmId) {
  if (typeof osmId !== "string") return null;
  const match = /^(node|way|relation)\/(\d+)$/.exec(osmId.trim());
  return match ? `venue-uk-${match[1][0]}${match[2]}` : null;
}

export function baseRefForPrice(id) {
  return typeof id === "string" && id.startsWith("venue-uk-") ? id.slice("venue-uk-".length) : null;
}

// The Exeter menu and branch page both list 23 Gandy Street, EX4 3LS.
// The drinks snapshot gives that exact address but no website. A mapped
// website, if supplied later, takes precedence over this reviewed address.
function reviewedBarWebsite(bar) {
  if (bar.osmId === "node/10074041598" && bar.name === "The Cocktail Club" &&
      bar.address === "23, Gandy Street, Exeter, EX4 3LS" && bar.postcode === "EX4 3LS") {
    return "https://www.thecocktailclub.com/bars/exeter";
  }
  return null;
}

const SLUG_BRANCH = /^https:\/\/www\.slugandlettuce\.co\.uk\/(?:bars\/)?([a-z0-9-]+)\/?$/;
const SLUG_MENU = /^https:\/\/www\.slugandlettuce\.co\.uk\/bars\/([a-z0-9-]+)\/menus$/;

function nearby(first, second) {
  return [first.lat, first.lng, second.lat, second.lng].every(Number.isFinite) &&
    haversineMeters(first.lat, first.lng, second.lat, second.lng) <= REDRAWN_PUB_METERS;
}

// A Slug & Lettuce pub can use a /bars/ menu when both snapshots identify
// the same outlet. Keep the pub identity for the rest of its prices.
export function addBarMenuIdentities(venues, servedRefs, identities, owners) {
  for (const bar of venues) {
    if (!bar.name || (bar.kind !== "bar" && bar.kind !== "pub")) continue;
    const ref = baseRefForPrice(ukBaseVenueId(bar.osmId));
    if (!ref || !servedRefs.has(ref)) continue;
    const pub = identities.get(bar.osmId);
    const website = bar.website ?? reviewedBarWebsite(bar);
    if (typeof website !== "string") continue;
    const slug = SLUG_BRANCH.exec(website)?.[1];
    if (bar.kind === "pub") {
      if (!slug || !pub || pub.name !== bar.name || !nearby(bar, pub) ||
          SLUG_BRANCH.exec(pub.website)?.[1] !== slug) continue;
    } else if (pub) continue;
    if (!slug && !/^https:\/\/[a-z0-9.-]+\/bars\/[a-z0-9-]+\/?$/i.test(website)) continue;
    const menuOwner = slug ? owners.get(ref) : undefined;
    identities.set(bar.osmId, { ...pub, bar: { ...bar, website, menuOwner } });
  }
}

function sameBar(row, bar) {
  if (!bar || row.name !== bar.name) return false;
  const sameId = row.venueId === ukBaseVenueId(bar.osmId) || (bar.menuOwner && row.venueId === bar.menuOwner);
  return !!sameId && nearby(row, bar);
}

// Slug & Lettuce added /bars/ to its menu links. A town word alone cannot
// distinguish Manchester Piccadilly from Manchester Deansgate. Other URLs
// still go through the usual branch check unless the exact menu matches.
export function barMenuMatch(row, bar) {
  const slug = SLUG_MENU.exec(row.sourceUrl)?.[1];
  if (slug) return sameBar(row, bar) && SLUG_BRANCH.exec(bar.website)?.[1] === slug;
  if (sameBar(row, bar) && row.sourceUrl === bar.website.replace(/\/$/, "") + "/menus/drinks-menu") return true;
  return null;
}

export function addReviewedTwinOwners(owners, servedRefs, snapshotPubs, pubIdentities) {
  // The source still identifies the original building. Carry the verified
  // listing to the surviving pin only after the shard build merged this pair.
  const snapshotByRef = new Map(snapshotPubs.map((pub) => [baseRefForPrice(ukBaseVenueId(pub.osmId)), pub]));
  for (const [way, node] of reviewedOsmTwins(snapshotByRef)) {
    if (servedRefs.has(way) || !servedRefs.has(node)) continue;
    owners.set(way, owners.get(node) ?? `venue-uk-${node}`);
    const building = pubIdentities.get(snapshotByRef.get(way).osmId);
    const website = snapshotByRef.get(node).website;
    if (building && !building.website && website) building.twinWebsite = website;
  }
}
