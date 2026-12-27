import "server-only";

import { hash } from "node:crypto";
import { promises as fs } from "fs";
import path from "path";

import { canonicalOsmId } from "@/lib/harvestFold";
import { cityVenueIdForPub } from "@/lib/cityVenueId.mjs";
import {
  londonOsmCandidates,
  londonOsmIdentity,
  londonOsmOwner,
  type LondonOsmCandidate,
  type OuterLondonCuratedVenue,
} from "@/lib/outerLondonOwnership.mjs";
import { LONDON_VENUE_OSM_FILE } from "@/lib/londonVenueOsmFile.mjs";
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

async function readLondonCandidates(
  venues: OuterLondonCuratedVenue[],
  sourcePath: string,
): Promise<LondonOsmCandidate[]> {
  const file = path.join(/* turbopackIgnore: true */ process.cwd(), LONDON_VENUE_OSM_FILE);
  const expected = process.env.PUBMAX_UK_OSM_DIGEST;
  try {
    const pack = JSON.parse(await fs.readFile(/* turbopackIgnore: true */ file, "utf8"));
    // Unbundled readers have no build stamp. A changed source invalidates
    // their local copy even if the slim venue list has not changed.
    const current = expected
      ? expected === pack.source
      : await localSourceMatches(sourcePath, file, pack.bytes);
    if (
      current &&
      Array.isArray(pack.rows) &&
      pack.digest === hash("sha256", londonOsmIdentity(venues, pack.source, pack.rows))
    ) {
      return pack.rows;
    }
  } catch {
    // A missing or partial build can still use the source snapshot.
  }
  const raw = await fs.readFile(/* turbopackIgnore: true */ sourcePath);
  if (expected && hash("sha256", raw) !== expected) throw new Error("UK OSM source does not match this build");
  const pubs = JSON.parse(raw.toString("utf8"))?.pubs;
  if (!Array.isArray(pubs)) throw new Error("Missing UK OSM pubs");
  return londonOsmCandidates(venues, pubs);
}

async function localSourceMatches(sourcePath: string, file: string, bytes: number) {
  const source = await fs.stat(/* turbopackIgnore: true */ sourcePath);
  const pack = await fs.stat(/* turbopackIgnore: true */ file);
  return source.size === bytes && Math.max(source.mtimeMs, source.ctimeMs) <= pack.mtimeMs;
}

async function attachCityOsmIds(
  cityId: string,
  index: Map<string, IndexedVenue>,
): Promise<boolean> {
  try {
    const aliases = await loadVenueAliasResolver({ joined: false });
    function attach(venueId: string | null, rawId: unknown) {
      if (!venueId || typeof rawId !== "string") return;
      const osmId = canonicalOsmId(rawId);
      const entry = index.get(aliases.canonical(venueId));
      if (!osmId || !entry) return;
      const osmIds = entry.venue.osmIds ?? [];
      if (!osmIds.includes(osmId)) osmIds.push(osmId);
      entry.venue.osmIds = osmIds;
      entry.venue.osmId ??= osmId;
    }

    // venue-osm-index declares these paths. Dynamic filesystem discovery
    // would otherwise trace the entire repository into each function.
    if (cityId === "london") {
      if (aliases.status !== "ready") return false;
      const venues = [...index.values()].map(({ venue }) => venue);
      const londonAliases: Record<string, string> = Object.create(null);
      for (const { id } of venues) {
        for (const storedId of aliases.storedIds(id)) londonAliases[storedId] = id;
      }
      const source = path.join(/* turbopackIgnore: true */ process.cwd(), UK_OSM_PUBS_FILE);
      const hasVenue = (id: string) => index.has(id);
      for (const row of await readLondonCandidates(venues, source)) {
        attach(londonOsmOwner(row, londonAliases, hasVenue), row[0]);
      }
    } else {
      const file = path.join(
        /* turbopackIgnore: true */ process.cwd(),
        "data",
        "cities",
        cityId,
        "osm_pubs.json",
      );
      const raw = await fs.readFile(/* turbopackIgnore: true */ file, "utf8");
      const pubs = JSON.parse(raw)?.pubs;
      if (!Array.isArray(pubs)) return false;
      for (const pub of pubs) attach(cityVenueIdForPub(cityId, pub), pub?.osmId);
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
