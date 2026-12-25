import "server-only";

import {
  clearVenueDetailFallbackForTests,
  readVenueDetailBase,
  resetVenueDetailArtifactForTests,
  resolveVenueDetailId,
  setVenueDetailArtifactFilesForTests,
} from "@/lib/venueDetailArtifact.server";
import { lookupCanonicalVenue, lookupRetiredIndexedVenue, venueOsmIds } from "@/lib/venueIndex";
import {
  lookupCanonicalVenueWithOsm,
  resetVenueOsmIndexForTests,
} from "@/lib/venueIndexOsm";
import { slimVenueToPin } from "@/lib/slimPins";
import { applyHarvestWebsiteMenu, isHttpsUrl } from "@/lib/harvestFold";
import { harvestOverlayStore } from "@/lib/harvestOverlayStore";
import { applyOfficialMenu, enrichVenueForDetail } from "@/lib/venueMenuEnrichment";
import { applyPlacesEnrichment } from "@/lib/venuePlacesEnrichment";
import { applyVenueSiteFacts } from "@/lib/venueSiteFacts";
import { siteFactsForVenue } from "@/lib/venueSiteFacts.server";
import { osmFactsForOsmIds } from "@/lib/osmPubFacts.server";
import { placesRecordForVenue } from "@/lib/placesEnrichment.server";
import { enrichVenueWithRecordCopy } from "@/lib/venueRecordCopy.server";
import type { Venue } from "@/lib/venues";

export {
  getManifestReadAttemptsForTests,
  isVenueDetailId,
  venueFromDetailArtifact,
  type VenueDetailArtifact,
} from "@/lib/venueDetailArtifact.server";

// Only a venue the index knows reaches this cache, but a crawler walking every
// pub page still fills it with the whole city pack, and each entry is a fully
// enriched record. Bounded with insertion-order eviction, the same house
// pattern as lib/heritage.ts, so one warm function cannot hold every venue.
// A read refreshes an entry, so the order is least recently used.
const VENUE_DETAIL_CACHE_MAX_ENTRIES = 1_000;
let venueDetailCacheMax = VENUE_DETAIL_CACHE_MAX_ENTRIES;
type DetailEntry = { venue: Venue; overlayVenueIds?: string[]; priceDatasetDigest?: string };
const cachedDetails = new Map<string, DetailEntry>();

function setCachedDetail(id: string, entry: DetailEntry): void {
  if (cachedDetails.has(id)) cachedDetails.delete(id);
  cachedDetails.set(id, entry);
  while (cachedDetails.size > venueDetailCacheMax) {
    const oldest = cachedDetails.keys().next().value;
    if (oldest === undefined) break;
    cachedDetails.delete(oldest);
  }
}

export function venueDetailCachedIdsForTests(): string[] {
  return isTestRuntime() ? [...cachedDetails.keys()] : [];
}

export function setVenueDetailCacheMaxForTests(max: number | null): void {
  if (!isTestRuntime()) return;
  venueDetailCacheMax = max ?? VENUE_DETAIL_CACHE_MAX_ENTRIES;
}

/**
 * `retired` names a pub that left the map. Every reader treats it as `missing`
 * unless it opts in to show the tombstone: only /api/venue/[id] does, so the
 * map can say the pub may have closed. No page, unfurl or invite route answers
 * a retired id as a live pub.
 */
export type VenueDetailLookupResult =
  | { status: "found"; venue: Venue; priceDatasetDigest?: string; withLinks?: Promise<Venue> }
  | { status: "retired"; venue: Venue }
  | { status: "missing" }
  | { status: "unavailable" };

function isTestRuntime(): boolean {
  return (
    process.env.NODE_ENV === "test" ||
    Boolean(process.env.VITEST) ||
    Boolean(process.env.VITEST_WORKER_ID)
  );
}

type DetailBase = Exclude<VenueDetailLookupResult, { status: "found" }> | { status: "found"; entry: DetailEntry };

async function lookupVenueDetailBase(requestedId: string): Promise<DetailBase> {
  const resolved = await resolveVenueDetailId(requestedId);
  if (resolved.status !== "resolved") return resolved;
  const { id } = resolved;
  const cached = cachedDetails.get(id);
  if (cached) {
    // A hit moves the venue to the newest end, so the pubs people keep
    // opening tonight are the last the bound evicts.
    cachedDetails.delete(id);
    cachedDetails.set(id, cached);
    if (!cached.overlayVenueIds) cached.overlayVenueIds = await lookupOverlayIds(id);
    return { status: "found", entry: cached };
  }

  const venueLookup = await lookupCanonicalVenue(id);
  if (venueLookup.status === "unavailable") return { status: "unavailable" };
  if (venueLookup.status === "unknown") {
    const retired = await lookupRetiredIndexedVenue(venueLookup.canonicalId);
    return retired ? { status: "retired", venue: slimVenueToPin(retired.slimVenue) } : { status: "missing" };
  }

  const base = await readVenueDetailBase(id, venueLookup.slimVenue);
  if (!base) return { status: "unavailable" };
  const { priceDatasetDigest } = base;
  const venue = await enrichVenueWithRecordCopy(base.venue);

  try {
    const enriched = await enrichVenueForDetail(venue);
    const overlayVenueIds = await lookupOverlayIds(id);
    const entry = { venue: enriched, overlayVenueIds, priceDatasetDigest };
    setCachedDetail(id, entry);
    return { status: "found", entry };
  } catch {
    return { status: "found", entry: { venue, priceDatasetDigest } };
  }
}

async function lookupOverlayIds(id: string) {
  try {
    const lookup = await lookupCanonicalVenueWithOsm(id);
    return lookup.status === "found" ? venueOsmIds(lookup.venue) : undefined;
  } catch {
    return undefined;
  }
}

async function addHarvestLinks(venue: Venue, osmIds: string[]) {
  try {
    const reads = await Promise.all(osmIds.map((id) => harvestOverlayStore().getByVenueId(id)));
    if (reads.some((read) => read.status === "degraded")) return venue;
    return reads.reduce((current, read) => applyHarvestWebsiteMenu(current, read.overlay), venue);
  } catch {
    return venue;
  }
}

/** Only the pub document can stream the website and menu after the rest of the detail. */
export async function lookupVenueDetail(requestedId: string, { deferLinks = false } = {}): Promise<VenueDetailLookupResult> {
  const base = await lookupVenueDetailBase(requestedId);
  if (base.status !== "found") return base;
  const { venue, overlayVenueIds: osmIds = [], priceDatasetDigest } = base.entry;
  const result = { status: "found" as const, ...(priceDatasetDigest ? { priceDatasetDigest } : {}) };
  const complete = venue.website && isHttpsUrl(venue.website) && venue.menuUrl && isHttpsUrl(venue.menuUrl);
  const links = osmIds.length && !complete ? addHarvestLinks(venue, osmIds) : null;
  const [record, siteFacts, osmFacts] = await Promise.all([
    placesRecordForVenue(venue.id, osmIds),
    siteFactsForVenue(venue.id),
    osmFactsForOsmIds(osmIds),
  ]);
  // Places has priority over harvested websites. Editorial menus need the final postcode.
  const now = new Date();
  const finish = (detail: Venue) => {
    const located = applyOfficialMenu(applyPlacesEnrichment(applyVenueSiteFacts(detail, siteFacts, now), record, now));
    return osmFacts ? { ...located, osmFacts } : located;
  };
  if (!links) return { ...result, venue: finish(venue) };
  if (!deferLinks) return { ...result, venue: finish(await links) };
  const initial = finish(venue);
  // Never put a temporary destination under a finger. A harvested menu can precede an editorial fallback.
  if ((initial.menuUrl && (!venue.menuUrl || !isHttpsUrl(venue.menuUrl))) ||
      (initial.website && !isHttpsUrl(initial.website))) {
    return { ...result, venue: finish(await links) };
  }
  return { ...result, venue: initial, withLinks: links.then(finish) };
}

/** The address a detail read shows, without the network overlays that never change it. */
export async function venueDetailAddress(requestedId: string): Promise<string | undefined> {
  const resolved = await resolveVenueDetailId(requestedId);
  if (resolved.status !== "resolved") return undefined;
  const known = await lookupCanonicalVenueWithOsm(resolved.id);
  if (known.status !== "found") return undefined;
  const base = await readVenueDetailBase(resolved.id, known.slimVenue);
  if (!base) return undefined;
  return applyPlacesEnrichment(base.venue, await placesRecordForVenue(base.venue.id, venueOsmIds(known.venue))).address;
}

export async function getVenueDetail(requestedId: string): Promise<Venue | null> {
  const result = await lookupVenueDetail(requestedId);
  return result.status === "found" ? result.venue : null;
}

export function resetVenueDetailCachesForTests(): void {
  if (!isTestRuntime()) return;
  cachedDetails.clear();
  venueDetailCacheMax = VENUE_DETAIL_CACHE_MAX_ENTRIES;
  resetVenueDetailArtifactForTests();
  resetVenueOsmIndexForTests();
}

/** Clear venue entries only — leaves manifest cache as-is (for sticky-failure tests). */
export function clearVenueDetailEntriesForTests(): void {
  if (!isTestRuntime()) return;
  cachedDetails.clear();
  clearVenueDetailFallbackForTests();
}

export function setVenueDetailIndexFileForTests(file: string): void {
  if (!isTestRuntime()) return;
  cachedDetails.clear();
  setVenueDetailArtifactFilesForTests({ indexFile: file });
}

export function setVenueDetailRowsFileForTests(file: string): void {
  if (!isTestRuntime()) return;
  cachedDetails.clear();
  setVenueDetailArtifactFilesForTests({ rowsFile: file });
}
