import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  DESK_PACK_PATH,
  parseDeskPack,
  type DeskVenueLoad,
} from "@/lib/nearDeskVenues";

let londonDeskPack: DeskVenueLoad | null = null;
let londonDeskPackLoad: Promise<DeskVenueLoad> | null = null;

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
