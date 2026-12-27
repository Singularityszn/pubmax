export function comparablePint(input?: {
  cheapestPrice?: unknown;
  priceSource?: unknown;
  anchorLabel?: unknown;
  measure?: unknown;
  cheapestPint?: unknown;
}): number | null;
export function pintObservationTime(value: unknown, now?: number): number | null;
export function isBoardBeerPint(label: unknown, serving: unknown): boolean;
export function isComparablePintServing(input?: { measure?: unknown; cheapestPint?: unknown }): boolean;
export function isPintServingField(serving: unknown): boolean;
