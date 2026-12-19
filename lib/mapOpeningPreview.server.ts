import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { applyOfficialMenu, enrichVenueForDetail } from "@/lib/venueMenuEnrichment";
import { openingGround } from "@/lib/mapOpeningGround";
import { openingPreviewDiscs, type OpeningPreviewDisc } from "@/lib/mapOpeningPreviewDiscs";
import type { OpeningGround } from "@/lib/mapOpeningSnapshot";
import type { Venue } from "@/lib/venues";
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
    return openingPreviewDiscs(rows as SlimVenue[]);
  } catch {
    return [];
  }
}

type OpeningDetail = NonNullable<ReturnType<typeof openingPriceEvidence>> & { detail: Venue };

async function loadOpeningPricedVenues(): Promise<(OpeningPricedVenue & OpeningDetail)[]> {
  try {
    const payload = JSON.parse(await readFile(join(process.cwd(), "public", "data", "venues_slim.core.json"), "utf8"));
    if (EXPECTED_MAP_DATA_REVISION && payload.revision !== EXPECTED_MAP_DATA_REVISION) return [];
    const rows = rowsFromSlimPayload(payload) as SlimVenue[] | null;
    if (!rows || typeof payload.d !== "string" || !payload.d) return [];
    const evidence = new Map<string, OpeningDetail>();
    await Promise.all(rows.map(async (row) => {
      if (typeof row.id !== "string" || typeof row.cheapestPrice !== "number") return;
      const detail = await readVenueDetailBase(row.id, row);
      if (!detail || detail.venue.id !== row.id || detail.venue.cheapestPrice !== row.cheapestPrice) return;
      const priced = openingPriceEvidence(row.cheapestPrice, detail.venue.prices, payload.d, detail.priceDatasetDigest ?? "");
      if (priced && ((row.priceSource && row.priceSource !== priced.source) || (row.priceObservedAt && row.priceObservedAt !== priced.date))) return;
      if (priced) evidence.set(row.id, { ...priced, detail: detail.venue });
    }));
    const visible = openingPricedVenues(rows.filter((row) => evidence.has(row.id))).flatMap((pin) => {
      const priced = evidence.get(pin.id);
      return priced ? [{ ...pin, ...priced }] : [];
    });
    return Promise.all(visible.map(async (pin) => ({
      ...pin, detail: applyOfficialMenu(await enrichVenueForDetail(pin.detail)),
    })));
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
