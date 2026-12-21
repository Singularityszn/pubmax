import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  isWorkFriendlyVenueKind,
  type WorkFriendlyVenueKind,
} from "@/lib/ask/conciergeTools";
import { getCity, type CityId } from "@/lib/cities";
import {
  DESK_PACK_PATH,
  parseDeskPack,
  type DeskVenueLoad,
} from "@/lib/nearDeskVenues";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { displayVenueName } from "@/lib/venueDisplay";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

// The city slim-pack fallback for `find_desk`. London uses the Work Finder pack
// and its shared parser below, which also admits pubs only when the pack records
// Wi-Fi.

type DeskVenue = {
  id: string;
  name: string;
  area: string;
  lat: number;
  lng: number;
  kind: WorkFriendlyVenueKind;
};

export type DeskVenueRead = {
  venues: DeskVenue[];
  /** `unavailable` = the pack could not be read. Never "nobody is here". */
  status: "ready" | "unavailable";
};

const cache = new Map<CityId, DeskVenueRead>();
const inflight = new Map<CityId, Promise<DeskVenueRead>>();
let londonDeskPack: DeskVenueLoad | null = null;
let londonDeskPackLoad: Promise<DeskVenueLoad> | null = null;

function toDeskVenue(value: unknown): DeskVenue | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (!isWorkFriendlyVenueKind(row.kind)) return null;
  if (typeof row.id !== "string" || !row.id || isVerifiedClosedVenue(row.id)) return null;
  if (typeof row.name !== "string" || !row.name) return null;
  if (typeof row.lat !== "number" || !Number.isFinite(row.lat)) return null;
  if (typeof row.lng !== "number" || !Number.isFinite(row.lng)) return null;
  const area = typeof row.borough === "string" ? row.borough : "";
  return {
    id: row.id,
    name: displayVenueName(row.name),
    area,
    lat: row.lat,
    lng: row.lng,
    kind: row.kind,
  };
}

/** Read the city pack's work-friendly rows. A failed read says so. */
export async function loadDeskVenues(cityId: CityId): Promise<DeskVenueRead> {
  const hit = cache.get(cityId);
  if (hit) return hit;
  const pending = inflight.get(cityId);
  if (pending) return pending;

  const load = (async (): Promise<DeskVenueRead> => {
    try {
      const publicPath = getCity(cityId).slimVenuesPath.replace(/^\//, "");
      const raw = await readFile(
        path.join(
          /* turbopackIgnore: true */ process.cwd(),
          "public",
          publicPath,
        ),
        "utf8",
      );
      const parsed: unknown = JSON.parse(raw);
      const rows = rowsFromSlimPayload(parsed) ?? [];
      const venues = rows
        .map(toDeskVenue)
        .filter((venue): venue is DeskVenue => venue !== null);
      const result: DeskVenueRead = { venues, status: "ready" };
      cache.set(cityId, result);
      return result;
    } catch {
      // A read we could not run is not an empty city.
      return { venues: [], status: "unavailable" };
    }
  })();
  inflight.set(cityId, load);
  try {
    return await load;
  } finally {
    if (inflight.get(cityId) === load) inflight.delete(cityId);
  }
}

/** Read the same sourced pack and parser that the London Work Finder uses. */
export async function loadLondonDeskPack(): Promise<DeskVenueLoad> {
  if (londonDeskPack) return londonDeskPack;
  if (londonDeskPackLoad) return londonDeskPackLoad;

  londonDeskPackLoad = (async () => {
    try {
      const publicPath = DESK_PACK_PATH.replace(/^\//, "");
      const raw = await readFile(
        path.join(
          /* turbopackIgnore: true */ process.cwd(),
          "public",
          publicPath,
        ),
        "utf8",
      );
      const loaded = parseDeskPack(JSON.parse(raw) as unknown);
      if (loaded.status === "ready") londonDeskPack = loaded;
      return loaded;
    } catch {
      return { status: "failed", venues: [], observedAt: null, source: "osm" };
    }
  })();

  try {
    return await londonDeskPackLoad;
  } finally {
    londonDeskPackLoad = null;
  }
}
