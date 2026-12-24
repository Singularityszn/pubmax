import { measureIsPint, type DrinkMeasure } from "@/lib/drinkMeasure";
import { londonDayKey } from "@/lib/londonHour";

/**
 * Midnight in London on 25 December 2026. Before it, Regular and Local Legend
 * counted pints, and one earned that way is kept. A fixed date, so it never moves.
 */
const VISITS_COUNT_FROM = Date.parse("2026-12-25T00:00:00Z");

/** The whole of a history as Regular and Local Legend read it. */
export type BadgeVisits = {
  /** Pints logged before the change, the count the old badges read. */
  pintsBefore: number;
  /** Pub and London day pairs with a price, before the change. */
  visitsBefore: number;
  /** Pub and London day pairs with a price, since the change. */
  visitsSince: number;
};

type VisitDrop = {
  venueId?: unknown;
  createdAt?: unknown;
  priceGbp?: unknown;
  menuPrices?: unknown;
  measure?: DrinkMeasure | null;
};

function hasPrice({ priceGbp, menuPrices }: VisitDrop): boolean {
  // A checked menu keeps its prices in a list, with no single price of its own.
  return (typeof priceGbp === "number" && Number.isFinite(priceGbp) && priceGbp > 0)
    || (Array.isArray(menuPrices) && menuPrices.length > 0);
}

/** Counts a history page by page. A pub counts once a London day across every page. */
export function badgeVisitTally() {
  const before = new Set<string>();
  const since = new Set<string>();
  let pintsBefore = 0;
  return {
    add(drops: readonly VisitDrop[]) {
      for (const drop of drops) {
        const at = typeof drop.createdAt === "string" ? Date.parse(drop.createdAt) : Number.NaN;
        if (!Number.isFinite(at)) continue;
        const old = at < VISITS_COUNT_FROM;
        if (old && measureIsPint(drop.measure)) pintsBefore += 1;
        const venueId = typeof drop.venueId === "string" ? drop.venueId.trim() : "";
        if (venueId && hasPrice(drop)) (old ? before : since).add(`${venueId}|${londonDayKey(at)}`);
      }
    },
    result: (): BadgeVisits => ({ pintsBefore, visitsBefore: before.size, visitsSince: since.size }),
  };
}

/** The counts an author read carries, or undefined from an answer cached before it did. */
export function badgeVisitsFrom(body: unknown): BadgeVisits | undefined {
  const value = (body as { badgeVisits?: Partial<BadgeVisits> | null } | null)?.badgeVisits;
  if (!value) return undefined;
  const { pintsBefore, visitsBefore, visitsSince } = value;
  const count = (entry: unknown): entry is number => Number.isSafeInteger(entry) && (entry as number) >= 0;
  return count(pintsBefore) && count(visitsBefore) && count(visitsSince)
    ? { pintsBefore, visitsBefore, visitsSince } : undefined;
}
