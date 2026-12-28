// The map opens on a viewport, not on a borough. A fixed grid keeps the first
// request proportional to what the reader can see and makes a pan predictable.
// The client reads these values from the manifest, so the grid can change with
// a data refresh without shipping a second copy of the maths in the bundle.
export const SPATIAL_GRID = {
  originLat: 51.25,
  originLon: -0.575,
  latStep: 0.025,
  lonStep: 0.025,
};

export function spatialCellIndex(lat, lng, grid = SPATIAL_GRID) {
  return {
    lat: Math.floor((lat - grid.originLat) / grid.latStep),
    lon: Math.floor((lng - grid.originLon) / grid.lonStep),
  };
}

export function spatialCellId(latIndex, lonIndex, grid = SPATIAL_GRID) {
  const lat = grid.originLat + latIndex * grid.latStep;
  const lon = grid.originLon + lonIndex * grid.lonStep;
  return `${lat.toFixed(3)}_${lon.toFixed(3)}`;
}

/** Partition every slim row into one deterministic geographic cell. */
export function classifySpatialShards(slim, grid = SPATIAL_GRID) {
  const cells = new Map();
  for (const venue of slim) {
    const { lat, lon } = spatialCellIndex(Number(venue.lat), Number(venue.lng), grid);
    const id = spatialCellId(lat, lon, grid);
    const existing = cells.get(id);
    if (existing) existing.venues.push(venue);
    else cells.set(id, { lat, lon, venues: [venue] });
  }
  return new Map(
    [...cells.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([id, cell]) => [
      id,
      cell,
    ]),
  );
}
