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
