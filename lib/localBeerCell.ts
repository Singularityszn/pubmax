// Cache a price answer by a coarse area of public pins. Never send the user's position.
const STEPS = 4;

export function localBeerCell(pub: { lat: number; lng: number }) {
  return `${Math.floor(pub.lat * STEPS)}_${Math.floor(pub.lng * STEPS)}`;
}

export function localBeerBounds(cell: string) {
  const match = /^(\d{3})_(-?\d{1,2})$/.exec(cell);
  if (!match) return null;
  const south = Number(match[1]) / STEPS;
  const west = Number(match[2]) / STEPS;
  if (south < 49 || south >= 61 || west < -11 || west >= 2 || localBeerCell({ lat: south, lng: west }) !== cell) return null;
  return { south, west, north: south + 1 / STEPS, east: west + 1 / STEPS };
}
