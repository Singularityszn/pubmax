// Cache a price answer by a coarse area of public pins. Never send the user's position.
const STEPS = 4;

export function localBeerCell(pub: { lat: number; lng: number }) {
  return `${Math.floor(pub.lat * STEPS)}_${Math.floor(pub.lng * STEPS)}`;
}

export function localBeerBounds(cell: string) {
  if (!/^\d{3}_-?\d{1,2}$/.test(cell)) return null;
  const [south, west] = cell.split("_").map((n) => Number(n) / STEPS);
  if (south < 49 || south >= 61 || west < -11 || west >= 2 || localBeerCell({ lat: south, lng: west }) !== cell) return null;
  return { south, west, north: south + 1 / STEPS, east: west + 1 / STEPS };
}
