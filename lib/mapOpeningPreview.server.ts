import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import { venueMenuForInspector } from "@/lib/venueMenu";
import type { Drink } from "@/lib/drinks";
import { applyOfficialMenu, enrichVenueForDetail } from "@/lib/venueMenuEnrichment";
import { openingGround } from "@/lib/mapOpeningGround";
import { openingPreviewDiscs, type OpeningPreviewDisc } from "@/lib/mapOpeningPreviewDiscs";
import type { OpeningGround } from "@/lib/mapOpeningSnapshot";
import type { Venue } from "@/lib/venues";
import { omitClosedCuratedVenues } from "@/lib/verifiedClosedPubs";
import type { SlimVenue } from "@/lib/venuesSlim";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { openingPricedVenues, type OpeningPricedVenue } from "@/lib/mapOpeningPricedVenues";
import { EXPECTED_MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { readVenueDetailBase } from "@/lib/venueDetailArtifact.server";
import { openingPriceEvidence } from "@/lib/mapOpeningPriceEvidence";

/**
 * The opening discs for prerendered /map and home, read from the eager cell a
 * first visit loads (MAP_EAGER_VENUE_INDEX_FILE in lib/mapEagerVenueIndexFile.mjs).
 * The path is spelled as literals so Next traces it statically. Prerendered
 * /map reads it at build. /map/london reads it once per server instance
 * (loadMapOpeningLayers), so the file must be in that route's trace. eslint.config.mjs holds the literal spelling, and
 * __tests__/mapOpeningPreview.test.ts holds the file read to that constant. A file that cannot be read or parsed answers no discs: the map then opens exactly as it did before
 * this preview existed, which is never wrong, only slower.
 */
export async function loadMapOpeningPreview(): Promise<OpeningPreviewDisc[]> {
  try {
    const raw = await readFile(
      join(process.cwd(), "public", "data", "venues_slim.core.json"),
      "utf8",
    );
    const rows = rowsFromSlimPayload(JSON.parse(raw));
    if (!rows) return [];
    return openingPreviewDiscs(omitClosedCuratedVenues(rows as SlimVenue[]));
  } catch {
    return [];
  }
}

type OpeningDetail = NonNullable<ReturnType<typeof openingPriceEvidence>> & { detail: Venue; drinks: Drink[] };

async function loadOpeningPricedVenues(): Promise<(OpeningPricedVenue & OpeningDetail)[]> {
  try {
    const payload = JSON.parse(await readFile(join(process.cwd(), "public", "data", "venues_slim.core.json"), "utf8"));
    if (EXPECTED_MAP_DATA_REVISION && payload.revision !== EXPECTED_MAP_DATA_REVISION) return [];
    const shipped = rowsFromSlimPayload(payload) as SlimVenue[] | null;
    if (!shipped || typeof payload.d !== "string" || !payload.d) return [];
    const rows = omitClosedCuratedVenues(shipped);
    // Only open the records of the pins that fit. A rejected pin leaves its
    // place to a figure the map draws elsewhere, never to another pub's.
    const byId = new Map(rows.map((row) => [row.id, row]));
    const evidence = new Map<string, OpeningDetail | null>();
    let pins = openingPricedVenues(rows);
    while (pins.some(({ id }) => !evidence.has(id))) {
      await Promise.all(pins.map(async ({ id }) => {
        if (evidence.has(id)) return;
        evidence.set(id, null);
        const row = byId.get(id);
        if (!row || typeof row.cheapestPrice !== "number") return;
        const detail = await readVenueDetailBase(id, row);
        if (!detail || detail.venue.id !== id || detail.venue.cheapestPrice !== row.cheapestPrice) return;
        const priced = openingPriceEvidence(row.cheapestPrice, detail.venue.prices, payload.d, detail.priceDatasetDigest ?? "");
        if (!priced || (row.priceSource && row.priceSource !== priced.source) || (row.priceObservedAt && row.priceObservedAt !== priced.date)) return;
        const venue = applyOfficialMenu(await enrichVenueForDetail(detail.venue));
        const updates = await curatedVenuePriceUpdatesFor(venue);
        evidence.set(id, { ...priced, detail: venue, drinks: venueMenuForInspector(venue, updates?.drink) });
      }));
      if (pins.every(({ id }) => evidence.get(id))) break;
      pins = openingPricedVenues(rows, (id) => evidence.get(id) !== null);
    }
    return pins.flatMap((pin) => {
      const priced = evidence.get(pin.id);
      return priced ? [{ ...pin, ...priced }] : [];
    });
  } catch {
    return [];
  }
}

export type MapOpeningLayers = {
  discs: OpeningPreviewDisc[];
  ground: OpeningGround | null;
  earlyVenues: Awaited<ReturnType<typeof loadOpeningPricedVenues>>;
};

let openingLayers: Promise<MapOpeningLayers> | null = null;

async function readMapOpeningLayers(): Promise<{ layers: MapOpeningLayers; complete: boolean }> {
  const ground = openingGround;
  const wantsEarly = process.env.PUBMAX_EARLY_MAP_ENABLED?.trim() !== "0" && ground !== null;
  const [discs, earlyVenues] = await Promise.all([
    loadMapOpeningPreview(),
    wantsEarly ? loadOpeningPricedVenues() : [],
  ]);
  return {
    layers: { discs, ground, earlyVenues },
    complete: discs.length > 0 && (!wantsEarly || earlyVenues.length > 0),
  };
}

/**
 * Everything a London map document draws before the engine. Prerendered /map
 * reads it at build. /map/london renders per request, so the answer is held
 * for the life of the server: its inputs are shipped files that change only
 * on deploy, and reading every opening pub's detail per request would delay
 * the document it is meant to speed up. The shipped London pack always has
 * discs and early prices, so an answer missing either is a failed read and is
 * not held.
 */
export function loadMapOpeningLayers(): Promise<MapOpeningLayers> {
  if (!openingLayers) {
    const read = readMapOpeningLayers();
    const pending = read.then(({ layers }) => layers);
    openingLayers = pending;
    void read.then(({ complete }) => {
      if (!complete && openingLayers === pending) openingLayers = null;
    });
  }
  return openingLayers;
}
