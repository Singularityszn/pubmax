import "server-only";

import { readFileSync } from "node:fs";
import { join } from "node:path";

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
