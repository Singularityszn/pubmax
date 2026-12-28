import type { ShardManifest } from "./slimShardManifest";

type Grid = NonNullable<ShardManifest["grid"]>;
export const SPATIAL_GRID: Grid;
export function spatialCellIndex(lat: number, lng: number, grid?: Grid): { lat: number; lon: number };
export function spatialCellId(latIndex: number, lonIndex: number, grid?: Grid): string;
export function classifySpatialShards<T extends { lat: number; lng: number }>(
  rows: readonly T[], grid?: Grid,
): Map<string, { lat: number; lon: number; venues: T[] }>;
