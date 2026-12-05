export function isPastObservation(timestamp: number, now: number = Date.now()): boolean {
  return Number.isFinite(timestamp) && timestamp <= now;
}
