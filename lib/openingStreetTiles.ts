import type { AddProtocolAction, RequestTransformFunction } from "maplibre-gl";

import hashes from "@/lib/openingStreetTiles.json";
import { discardBody } from "@/lib/responseBody";

// OpenFreeMap's street tiles of the opening London view are most of what a cold
// map downloads. scripts/build_opening_street_tiles.mjs keeps only what the two
// basemap styles draw. These are the same streets at a third of the size, so a
// file that cannot be read gives way to the original tile.
const PROTOCOL = "pubmax-streets";
const OPENING_TILE = /^https:\/\/tiles\.openfreemap\.org\/planet\/\d{8}_\d{6}_pt\/12\/(\d+)\/(\d+)\.pbf$/;

const files = new Map(Object.entries(hashes));

async function readSlim(name: string, signal: AbortSignal): Promise<ArrayBuffer | null> {
  try {
    const response = await fetch(`/landing/map-opening/streets-12-${name}.pbf.gz?v=${files.get(name)}`, { signal });
    if (!response.ok || !response.body) {
      discardBody(response);
      return null;
    }
    return await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  } catch {
    signal.throwIfAborted();
    return null;
  }
}

const readStreets: AddProtocolAction = async ({ url }, { signal }) => {
  const [name = "", original = ""] = url.slice(`${PROTOCOL}://`.length).split("?");
  const slim = await readSlim(name, signal);
  if (slim) return { data: slim };
  const source = decodeURIComponent(original);
  const response = await fetch(source, { signal });
  if (!response.ok) {
    discardBody(response);
    throw new Error(`Street tile unavailable (${response.status}): ${source}`);
  }
  return { data: await response.arrayBuffer() };
};

const openingStreets: RequestTransformFunction = (url) => {
  const [, x, y] = OPENING_TILE.exec(url) ?? [];
  const name = `${x}-${y}`;
  return files.has(name) ? { url: `${PROTOCOL}://${name}?${encodeURIComponent(url)}` } : undefined;
};

/** The map option that reads the opening streets from our own smaller files. */
export function openingStreetRequests(
  engine: Pick<typeof import("maplibre-gl"), "addProtocol">,
): RequestTransformFunction | undefined {
  if (typeof DecompressionStream !== "function") return undefined;
  engine.addProtocol(PROTOCOL, readStreets);
  return openingStreets;
}
