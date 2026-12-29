// The SLIM venue index manifest: its shape and the one parser that admits it.
// lib/slimShards.ts loads by it, and lib/ukBasePubs.ts reads the UK base
// manifest through the same parser.

/** [minLng, minLat, maxLng, maxLat] — GeoJSON bbox order (matches the build). */
export type ShardBbox = [number, number, number, number];

export type ShardEntry = {
  id: string;
  core: boolean;
  url: string;
  count: number;
  bbox: ShardBbox;
  partition?: "borough" | "kind" | "grid";
  borough?: string;
  /** The hash of the cell's rows. The cell is asked for under it, not the deploy revision. */
  rowsHash?: string;
};

export type ShardManifest = {
  version: number;
  revision?: string;
  priceDatasetDigest?: string;
  grid?: { originLat: number; originLon: number; latStep: number; lonStep: number };
  shards: ShardEntry[];
};

export const LEGACY_SHARD_MANIFEST_VERSION = 1;
export const SPATIAL_SHARD_MANIFEST_VERSION = 2;
function isBbox(value: unknown): value is ShardBbox {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((n) => typeof n === "number" && Number.isFinite(n))
  );
}

function isGrid(value: unknown): value is ShardManifest["grid"] {
  if (typeof value !== "object" || value === null) return false;
  const grid = value as Record<string, unknown>;
  return ["originLat", "originLon", "latStep", "lonStep"].every(
    (key) => typeof grid[key] === "number" && Number.isFinite(grid[key]),
  );
}

function parseShardEntry(value: unknown): ShardEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const shard = value as Record<string, unknown>;
  if (typeof shard.id !== "string" || !shard.id) return null;
  if (typeof shard.url !== "string" || !shard.url) return null;
  if (typeof shard.count !== "number" || typeof shard.core !== "boolean" || !isBbox(shard.bbox)) return null;
  if (shard.partition !== undefined && shard.partition !== "borough"
    && shard.partition !== "kind" && shard.partition !== "grid") return null;
  if (shard.partition === "borough" && typeof shard.borough !== "string") return null;
  if ((shard.partition === "kind" || shard.partition === "grid") && shard.borough !== undefined) return null;
  if (shard.rowsHash !== undefined && (shard.core || typeof shard.rowsHash !== "string" || !/^[a-f0-9]{16}$/.test(shard.rowsHash))) return null;

  return {
    id: shard.id,
    core: shard.core,
    url: shard.url,
    count: shard.count,
    bbox: shard.bbox,
    ...(shard.partition !== undefined ? { partition: shard.partition } : {}),
    ...(typeof shard.borough === "string" ? { borough: shard.borough } : {}),
    ...(typeof shard.rowsHash === "string" ? { rowsHash: shard.rowsHash } : {}),
  };
}

/** Parse an unknown payload into a ShardManifest, or null if malformed. */
export function parseShardManifest(
  value: unknown,
  expectedVersion?: number,
  expectedRevision?: string,
): ShardManifest | null {
  if (typeof value !== "object" || value === null) return null;
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.version !== "number" ||
    !Number.isInteger(obj.version) ||
    (obj.version !== LEGACY_SHARD_MANIFEST_VERSION &&
      obj.version !== SPATIAL_SHARD_MANIFEST_VERSION) ||
    (expectedVersion !== undefined && obj.version !== expectedVersion)
  ) {
    return null;
  }
  if (
    (obj.revision !== undefined &&
      (typeof obj.revision !== "string" || obj.revision.length === 0)) ||
    (expectedRevision !== undefined && obj.revision !== expectedRevision)
  ) {
    return null;
  }
  if (!Array.isArray(obj.shards)) return null;
  const shards: ShardEntry[] = [];
  for (const raw of obj.shards) {
    const shard = parseShardEntry(raw);
    if (!shard) return null;
    shards.push(shard);
  }
  if (obj.grid !== undefined && !isGrid(obj.grid)) return null;
  return {
    version: obj.version,
    ...(typeof obj.revision === "string" ? { revision: obj.revision } : {}),
    ...(typeof obj.priceDatasetDigest === "string" && /^[A-Za-z0-9_-]{22}$/.test(obj.priceDatasetDigest) ? { priceDatasetDigest: obj.priceDatasetDigest } : {}),
    ...(obj.grid ? { grid: obj.grid } : {}),
    shards,
  };
}
