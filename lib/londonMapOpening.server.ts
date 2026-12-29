import "server-only";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { CityId } from "@/lib/cities";
import type { cityMapOpeningLayers } from "@/lib/cityMapOpening";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { loadMapOpeningLayers } from "@/lib/mapOpeningPreview.server";
import { loadMapBoroughBounds, loadZonePintIndex } from "@/lib/zonePintIndex.server";

export async function prepareLondonMapOpening() {
  const [openingLayers, zonePintIndex, boroughBounds] = await Promise.all([
    loadMapOpeningLayers(), loadZonePintIndex(), loadMapBoroughBounds(),
  ]);
  return { revision: MAP_DATA_REVISION, openingLayers, zonePintIndex, boroughBounds };
}

type Opening = Awaited<ReturnType<typeof prepareLondonMapOpening>>;
let prepared: Opening | undefined;

// An async read on the first request lets the loading boundary send the
// entire app shell before the pins. Read the small public snapshot once.
export function londonMapOpening(): Opening | Promise<Opening> {
  if (prepared) return prepared;
  if (process.env.NODE_ENV === "production" && process.env.PUBMAX_EARLY_MAP_ENABLED?.trim() !== "0") {
    try {
      const file = readFileSync(join(process.cwd(), "data", "generated", "london_map_opening.json"), "utf8");
      const data: Opening = JSON.parse(file);
      if (data.revision === MAP_DATA_REVISION && data.openingLayers.earlyVenues.length && data.openingLayers.discs.length) {
        prepared = data;
        return data;
      }
    } catch {
      // A build without the snapshot still uses the original verified records.
    }
  }
  return prepareLondonMapOpening();
}

type CityLayers = ReturnType<typeof cityMapOpeningLayers>;
type CityOpenings = { revision: string; cities: Partial<Record<CityId, CityLayers>> };
let cityOpenings: CityOpenings["cities"] | undefined;

/**
 * The opening layers the build wrote for a city other than London
 * (scripts/build_london_map_opening.mjs), or null: that city opens as it did
 * before, on its loading frame.
 */
export function cityMapOpening(cityId: CityId): CityLayers | null {
  if (!cityOpenings) {
    cityOpenings = {};
    if (process.env.PUBMAX_EARLY_MAP_ENABLED?.trim() !== "0") {
      try {
        const file = readFileSync(join(process.cwd(), "data", "generated", "city_map_openings.json"), "utf8");
        const data: CityOpenings = JSON.parse(file);
        if (data.revision === MAP_DATA_REVISION) cityOpenings = data.cities;
      } catch {
        // A build without the file has no city opening layers.
      }
    }
  }
  return cityOpenings[cityId] ?? null;
}
