import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import type { CuratedWalk } from "@/lib/curatedWalk";
import { curatedWalkReach } from "@/lib/curatedWalkReach";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { omitClosedCuratedVenues, omitVerifiedClosedPubs } from "@/lib/verifiedClosedPubs";
import type { SlimVenue } from "@/lib/venuesSlim";

// The index only changes on deploy, so one read serves the process. A failed
// read is not kept: it says nothing about the index.
let pending: Promise<SlimVenue[]> | null = null;

async function readMapPubs(): Promise<SlimVenue[]> {
  const file = path.join(process.cwd(), "public", "data", "venues_slim.json");
  const rows = rowsFromSlimPayload(JSON.parse(await readFile(file, "utf8")) as unknown) ?? [];
  return omitVerifiedClosedPubs(omitClosedCuratedVenues(rows as SlimVenue[]))
    .filter((venue) => isPubVenueKind(venue.kind));
}

/**
 * Counts pubs along a walk from the map's unfiltered slim index. The grouped
 * price dataset holds other kinds and coarser coordinates. Returns 0 when the
 * index cannot be read.
 */
export async function curatedWalkPubCount(walk: CuratedWalk): Promise<number> {
  const inflight = pending ?? (pending = readMapPubs());
  try {
    const nearWalk = curatedWalkReach(walk);
    return (await inflight).filter(({ lng, lat }) => nearWalk([lng, lat])).length;
  } catch {
    if (pending === inflight) pending = null;
    return 0;
  }
}
