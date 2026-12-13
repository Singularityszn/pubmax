/**
 * Where a price sits when we choose the newest of several. A date never hides a
 * price: an invalid or future date only ranks it last.
 */
export function observationOrder(timestamp: number, now: number = Date.now()): number {
  return Number.isFinite(timestamp) && timestamp <= now ? timestamp : Number.NEGATIVE_INFINITY;
}

export function observationOrderOf(value: string | null | undefined, now: number = Date.now()): number {
  return observationOrder(typeof value === "string" ? Date.parse(value) : Number.NaN, now);
}

type PriceObservation = { observedAt: string | null | undefined; priceGbp: number };

/**
 * Whether one price for a drink replaces another for the SAME drink. The newest
 * date wins. On a full tie the dearer price stands: a price never wins because
 * it is cheaper. A caller with a stronger-evidence rank applies it before this.
 */
export function priceObservationSupersedes(
  candidate: PriceObservation,
  held: PriceObservation,
  now: number = Date.now(),
): boolean {
  const candidateOrder = observationOrderOf(candidate.observedAt, now);
  const heldOrder = observationOrderOf(held.observedAt, now);
  return candidateOrder > heldOrder || (candidateOrder === heldOrder && candidate.priceGbp > held.priceGbp);
}

/**
 * The cheapest of DIFFERENT drinks in a pub's newest reading. Each drink first
 * keeps its one price by `priceObservationSupersedes`, so a cheaper duplicate of
 * one drink never sets the figure. Only a different drink can be cheaper.
 */
export function cheapestDrinkOfNewestReading<T>(
  rows: Iterable<T>,
  drinkKey: (row: T) => string,
  observation: (row: T) => PriceObservation,
  now: number = Date.now(),
): T | undefined {
  const perDrink = new Map<string, T>();
  for (const row of rows) {
    const key = drinkKey(row);
    const held = perDrink.get(key);
    if (held === undefined || priceObservationSupersedes(observation(row), observation(held), now)) perDrink.set(key, row);
  }
  let best: T | undefined;
  for (const row of perDrink.values()) {
    if (best === undefined) {
      best = row;
      continue;
    }
    const candidate = observation(row);
    const held = observation(best);
    const candidateOrder = observationOrderOf(candidate.observedAt, now);
    const heldOrder = observationOrderOf(held.observedAt, now);
    if (candidateOrder > heldOrder || (candidateOrder === heldOrder && candidate.priceGbp < held.priceGbp)) best = row;
  }
  return best;
}
