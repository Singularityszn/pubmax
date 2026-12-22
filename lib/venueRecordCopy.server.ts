import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";

import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { copyFactsForVenue, validateVenueRecordCopy } from "@/lib/venueRecordCopy";
import type { Venue } from "@/lib/venues";

let cachedEntries: Record<string, unknown> | undefined;
// Lookups that arrive together share one read instead of each parsing the pack.
let pendingEntries: Promise<Record<string, unknown> | undefined> | undefined;

async function readEntries(): Promise<Record<string, unknown> | undefined> {
  const pack = JSON.parse(await readFile(path.join(process.cwd(), "data/venue_copy/london.json"), "utf8"));
  if (pack.version !== 2 || pack.model !== "gemini-2.5-flash-lite" ||
      !pack.venues || typeof pack.venues !== "object" || Array.isArray(pack.venues)) return undefined;
  return pack.venues;
}

/** Selected-pub detail only. A missing pack or changed supporting fact shows no copy. */
export async function enrichVenueWithRecordCopy(venue: Venue): Promise<Venue> {
  try {
    if (!cachedEntries) {
      pendingEntries ??= readEntries().finally(() => {
        pendingEntries = undefined;
      });
      cachedEntries = await pendingEntries;
      if (!cachedEntries) return venue;
    }
    const facts = copyFactsForVenue(venue);
    if (!facts) return venue;
    // A merged pub's copy stays filed under its retired id. It still shows while
    // the borough and amenities it was grounded on hold for the surviving pub.
    for (const id of (await loadVenueAliasResolver({ joined: false })).storedIds(venue.id)) {
      const recordCopy = validateVenueRecordCopy({ ...facts, venueId: id }, cachedEntries?.[id]);
      if (recordCopy) return { ...venue, recordCopy };
    }
    return venue;
  } catch {
    return venue;
  }
}
