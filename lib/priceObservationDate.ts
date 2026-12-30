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

type PriceObservation = { observedAt: string | null | undefined; priceGbp: number; drinkLabel?: string | null };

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
 * one drink never sets the figure. A full menu starts a reading. Later checks
 * of individual drinks update that reading until the next menu replaces it.
 * Without a full menu marker the latest observation time still wins.
 * A tie favours a named drink, then the first normalised drink key.
 */
export function cheapestDrinkOfNewestReading<T>(
  rows: Iterable<T>,
  drinkKey: (row: T) => string,
  observation: (row: T) => PriceObservation,
  now: number = Date.now(),
  isFullMenu?: (row: T) => boolean,
): T | undefined {
  let menuTime = Number.NEGATIVE_INFINITY;
  const perDrink = new Map<string, T>();
  for (const row of rows) {
    if (isFullMenu?.(row)) menuTime = Math.max(menuTime, observationOrderOf(observation(row).observedAt, now));
    const key = drinkKey(row);
    const held = perDrink.get(key);
    if (held === undefined || priceObservationSupersedes(observation(row), observation(held), now)) perDrink.set(key, row);
  }
  // Compare the actual dates above before grouping the current menu and its updates.
  const newest = Number.isFinite(menuTime) ? menuTime : Number.POSITIVE_INFINITY;
  let best: T | undefined;
  for (const [key, row] of perDrink) {
    if (best === undefined) {
      best = row;
      continue;
    }
    const candidate = observation(row);
    const held = observation(best);
    const candidateOrder = Math.min(newest, observationOrderOf(candidate.observedAt, now));
    const heldOrder = Math.min(newest, observationOrderOf(held.observedAt, now));
    if (candidateOrder !== heldOrder) {
      if (candidateOrder > heldOrder) best = row;
    } else if (candidate.priceGbp !== held.priceGbp) {
      if (candidate.priceGbp < held.priceGbp) best = row;
    } else {
      const named = Boolean(candidate.drinkLabel?.trim());
      const heldNamed = Boolean(held.drinkLabel?.trim());
      if (named !== heldNamed ? named : key < drinkKey(best)) best = row;
    }
  }
  return best;
}
