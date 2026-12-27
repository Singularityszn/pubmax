// The opening camera keeps its UK framing. Navigation covers the west coast of Ireland too.
export const UK_AND_IRELAND_BOUNDS = [[-10.8, 49.8], [1.9, 61]];

// The French coast clips the south-east corner of the map.
const FRENCH_COAST = [[51, 1.45], [51.2, 2.2], [49, 2.2], [49, 0], [50, 0], [50.35, 1.2]];

export function inPubMapBounds(lat, lng) {
  const [[west, south], [east, north]] = UK_AND_IRELAND_BOUNDS;
  if (!(lat >= south && lat <= north && lng >= west && lng <= east)) return false;
  if (lng < 0 || lat > 51.2) return true;
  let inside = false;
  FRENCH_COAST.forEach(([aLat, aLng], index) => {
    const [bLat, bLng] = FRENCH_COAST.at(index - 1);
    if (aLng > lng !== bLng > lng && lat < ((bLat - aLat) * (lng - aLng)) / (bLng - aLng) + aLat) inside = !inside;
  });
  return !inside;
}
