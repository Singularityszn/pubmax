import { readFileSync } from "node:fs";
import { listingPackRows, pubWatchPageAdditions } from "@/lib/harvest/listingPackRows";
import { isPubWatchMenuWine, PUBWATCH_PUBLISHER, publishablePubWatchRows, PUBWATCH_PACKS, pubWatchPageNamesPub, pubWatchVenueRef } from "@/lib/harvest/pubwatch";
import { haversineMeters, normalizeVenueIdentityName } from "./venueCanonicalization.mjs";

const { pairs } = JSON.parse(readFileSync(new URL("../../data/uk_prices/pubwatch_redraws.json", import.meta.url), "utf8"));

function osmId(ref) {
  return ref.replace(/^([nwr])(\d+)$/, (_, type, id) => `${{ n: "node", w: "way", r: "relation" }[type]}/${id}`);
}

function sameLocation(prior, current, radius) {
  return current && current.postcode === prior.postcode &&
    normalizeVenueIdentityName(current.name) === normalizeVenueIdentityName(prior.name) &&
    [prior.lat, prior.lng, current.lat, current.lng].every(Number.isFinite) &&
    haversineMeters(prior.lat, prior.lng, current.lat, current.lng) <= radius;
}

// The URL always identifies the original object. Only a reviewed replacement
// that is still served at the same location can inherit a retired ref's prices.
export function resolvePubWatchListing(pathname, ref, { servedRefs, owners, pubIdentities, radius }) {
  if (!ref || !Object.keys(PUBWATCH_PACKS).some((pack) => pubWatchVenueRef(pathname, pack) === ref)) {
    return { refusal: "droppedOtherBranch" };
  }
  const original = pubIdentities.get(osmId(ref));
  const missing = servedRefs.size > 0 && !servedRefs.has(ref) && !owners.has(ref);
  const prior = missing ? pairs[ref] : null;
  if (missing && (!prior || !servedRefs.has(prior.successor))) return { refusal: "droppedUnresolvedVenue" };

  const name = original ? original.name : prior?.name;
  if (typeof name !== "string" || !name.trim()) return { refusal: "droppedUnnamed" };
  if (!pubWatchPageNamesPub(pathname, name, original)) return { refusal: "droppedOtherBranch" };
  if (!prior) return { ref };

  const current = pubIdentities.get(osmId(prior.successor));
  if (!sameLocation(prior, current, radius) || (original && !sameLocation(prior, original, radius))) {
    return { refusal: "droppedUnresolvedVenue" };
  }
  if (!pubWatchPageNamesPub(pathname, current.name)) return { refusal: "droppedOtherBranch" };
  return { ref: prior.successor };
}

const menuWines = JSON.parse(readFileSync(new URL("../../data/uk_prices/pubwatch_menu_wines.json", import.meta.url), "utf8"));
const menuRows = new WeakSet();

// Only a checked supplement can restrict a row. Pack fields grant no new authority.
export function pubWatchMenuFields(row) {
  return menuRows.has(row) ? { menuOnly: true } : {};
}

export function pubWatchListingRows(pack, rows, revisits, region) {
  const checked = revisits ? rows.concat(publishablePubWatchRows(pubWatchPageAdditions(pack, revisits))) : rows;
  if (menuWines.source !== PUBWATCH_PUBLISHER || pack.source !== menuWines.source) return checked;
  const supplement = { ...menuWines, rows: menuWines.rows.filter((row) =>
    isPubWatchMenuWine(row, menuWines.readAt) && URL.canParse(row.sourceUrl) &&
    pubWatchVenueRef(new URL(row.sourceUrl).pathname, region) === row.venueId?.slice("venue-uk-".length)) };
  const existing = { ...pack, rows: checked };
  const newPages = listingPackRows(existing, supplement).slice(checked.length);
  const additions = [...newPages, ...pubWatchPageAdditions(existing, supplement)];
  // A glass that passes the ordinary publisher checks keeps its usual uses.
  const glasses = new Set(publishablePubWatchRows(additions));
  for (const row of additions) {
    if (!glasses.has(row)) menuRows.add(row);
  }
  return checked.concat(additions);
}
