import "server-only";

import { promises as fs } from "fs";
import path from "path";

import { canonicalOsmId } from "@/lib/harvestFold";
import { cityVenueIdForPub } from "@/lib/cityVenueId.mjs";
import { outerLondonOwnerForPub } from "@/lib/outerLondonOwnership.mjs";
import { UK_OSM_PUBS_FILE } from "@/lib/ukOsmPubsFile.mjs";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import {
  lookupCanonicalVenueFromIndex,
  readCityVenueIndex,
  type CanonicalVenueLookup,
  type IndexedVenue,
} from "@/lib/venueIndex";

const cityOsmCache = new Map<string, Map<string, IndexedVenue>>();
const cityOsmLoads = new Map<string, Promise<Map<string, IndexedVenue> | null>>();

async function attachCityOsmIds(
  cityId: string,
  index: Map<string, IndexedVenue>,
): Promise<boolean> {
  try {
    // Both packs are DECLARED in lib/venueIndexTracing.mjs (pack
    // `venue-osm-index`), so the deployed function ships them whatever the
    // bundler can see. The marker is what stops the bundler ALSO widening the
    // trace to the whole repository: a path assembled from process.cwd() is
    // dynamic filesystem access, and Turbopack answers that by tracing every
    // source file and the public folder into the route. Measured 5 September
    // 2026 on a prebuilt preview upload: three functions (`/recap/[storyId]`,
    // `/invite/[token]` and its OG image) traced 10,061 files each, including
    // `docs/**`, and the upload then died with ENOENT on a document
    // `.vercelignore` keeps out of it.
    const sourcePath =
      cityId === "london"
        ? path.join(/* turbopackIgnore: true */ process.cwd(), UK_OSM_PUBS_FILE)
        : path.join(
            /* turbopackIgnore: true */ process.cwd(),
            "data",
            "cities",
            cityId,
            "osm_pubs.json",
          );
    const raw = await fs.readFile(/* turbopackIgnore: true */ sourcePath, "utf8");
    const pubs = JSON.parse(raw)?.pubs;
    if (!Array.isArray(pubs)) return false;
    const aliases = await loadVenueAliasResolver({ joined: false });
    const londonVenues =
      cityId === "london"
        ? [...index.values()].map(({ venue }) => ({
            id: venue.id,
            name: venue.name,
            lat: venue.lat,
            lng: venue.lng,
          }))
        : [];
    const londonAliases = Object.fromEntries(
      londonVenues.flatMap(({ id }) => aliases.storedIds(id).map((storedId) => [storedId, id])),
    );
    for (const pub of pubs) {
      const venueId =
        cityId === "london"
          ? pub?.curatedRef?.source === "curated-london-slim" &&
            typeof pub.curatedRef.id === "string"
            ? pub.curatedRef.id
            : pub?.curatedRef?.source === "outer-london-osm-seed"
              ? outerLondonOwnerForPub(pub, londonVenues, londonAliases)
              : ""
          : cityVenueIdForPub(cityId, pub);
      if (typeof pub?.osmId !== "string") continue;
      const osmId = canonicalOsmId(pub.osmId);
      if (!venueId || !osmId) continue;
      const entry = index.get(aliases.canonical(venueId));
      if (entry) {
        const osmIds = entry.venue.osmIds ?? [];
        if (!osmIds.includes(osmId)) osmIds.push(osmId);
        entry.venue.osmIds = osmIds;
        if (!entry.venue.osmId) entry.venue.osmId = osmId;
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function loadCityVenueIndex(
  city: { id: string; slimVenuesPath: string },
): Promise<Map<string, IndexedVenue> | null> {
  const publicPath = city.slimVenuesPath;
  const existing = cityOsmCache.get(publicPath);
  if (existing) return existing;
  const baseIndex = await readCityVenueIndex(city);
  if (!baseIndex) return null;
  const index = new Map<string, IndexedVenue>();
  for (const [id, entry] of baseIndex) {
    index.set(id, { venue: { ...entry.venue }, slimVenue: entry.slimVenue });
  }
  if (!(await attachCityOsmIds(city.id, index))) return null;
  cityOsmCache.set(publicPath, index);
  return index;
}

function getCityVenueIndex(city: { id: string; slimVenuesPath: string }) {
  const key = city.slimVenuesPath;
  const pending = cityOsmLoads.get(key);
  if (pending) return pending;
  const loading = loadCityVenueIndex(city).finally(() => {
    if (cityOsmLoads.get(key) === loading) cityOsmLoads.delete(key);
  });
  cityOsmLoads.set(key, loading);
  return loading;
}

export function resetVenueOsmIndexForTests(): void {
  if (
    process.env.NODE_ENV === "test" ||
    Boolean(process.env.VITEST) ||
    Boolean(process.env.VITEST_WORKER_ID)
  ) {
    cityOsmCache.clear();
    cityOsmLoads.clear();
  }
}

export async function lookupCanonicalVenueWithOsm(
  id: string,
): Promise<CanonicalVenueLookup> {
  return lookupCanonicalVenueFromIndex(id, getCityVenueIndex);
}
