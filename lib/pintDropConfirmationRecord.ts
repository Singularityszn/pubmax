// Browser-safe leaf for confirmation records, date checks and standing selection.
//
// `lib/pintDropConfirmation.ts` owns the producer policy and re-exports the
// record type and its date and basis checks. `lib/venues.ts` reads standing
// selection here to avoid an import cycle.
//
// The house rule this follows is AGENTS.md's: "A fact several modules need
// lives in ONE leaf module", the same shape `lib/handleNormalize.ts` has.

import { measureIsPint, type DrinkMeasure } from "@/lib/drinkMeasure";
import { isPastObservation } from "@/lib/priceObservationDate";

/** How a confirmation came about. Closed: nothing else may mint one. */
const PINT_DROP_CONFIRMATION_BASES = ["second_reporter", "moderator"] as const;
export type PintDropConfirmationBasis = (typeof PINT_DROP_CONFIRMATION_BASES)[number];

const BASIS_SET: ReadonlySet<string> = new Set(PINT_DROP_CONFIRMATION_BASES);

export function isPintDropConfirmationBasis(
  value: unknown,
): value is PintDropConfirmationBasis {
  return typeof value === "string" && BASIS_SET.has(value);
}

/**
 * The minted record. `confirmationId` is the handle the Pint Index cites, so it
 * is stored rather than derived: a citation nobody can look up is not evidence.
 */
export type PintDropConfirmation = {
  confirmationId: string;
  /** ISO instant the confirmation was minted (server clock, never a client's). */
  confirmedAt: string;
  basis: PintDropConfirmationBasis;
  /**
   * The peer drop that agreed. Present on `second_reporter` only - a moderator
   * confirmation is one person's decision and names no second reporter.
   */
  confirmingDropId?: string;
};

/**
 * Does this confirmation stand? A confirmation does not age out (captain, 5 Dec
 * 2026). One with no date or a date in the future is a bad row.
 */
export function confirmationIsLive(
  confirmation: PintDropConfirmation | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!confirmation) return false;
  const at = Date.parse(confirmation.confirmedAt);
  if (!Number.isFinite(at)) return false;
  return at <= now;
}

type ConfirmationDrop = {
  id?: string;
  createdAt: string;
  priceGbp: number | null;
  measure?: DrinkMeasure;
  provenance?: string;
  optimistic?: unknown;
  confirmation?: PintDropConfirmation | null;
};

function isPintPriced(drop: ConfirmationDrop): boolean {
  return (
    !drop.optimistic &&
    drop.provenance !== "demo" &&
    typeof drop.priceGbp === "number" &&
    Number.isFinite(drop.priceGbp) &&
    measureIsPint(drop.measure)
  );
}

export function confirmationPartnerIndex(
  drops: readonly ConfirmationDrop[],
  now: number = Date.now(),
): Map<string, ConfirmationDrop[]> {
  const index = new Map<string, ConfirmationDrop[]>();
  for (const drop of drops) {
    const id = drop.confirmation?.confirmationId;
    if (id === undefined || !isPintPriced(drop) || !isPastObservation(Date.parse(drop.createdAt), now)) continue;
    const candidates = index.get(id) ?? [];
    if (candidates.length === 0 || (candidates.length === 1 && candidates[0] !== drop && (drop.id === undefined || candidates[0].id !== drop.id))) {
      candidates.push(drop);
      index.set(id, candidates);
    }
  }
  return index;
}

export function confirmationPairPresent(
  drop: ConfirmationDrop,
  drops: readonly ConfirmationDrop[],
  now: number = Date.now(),
  index = confirmationPartnerIndex(drops, now),
): boolean {
  const confirmation = drop.confirmation;
  if (!confirmation || !isPastObservation(Date.parse(drop.createdAt), now)) return false;
  if (confirmation.basis !== "second_reporter") return true;
  return (index.get(confirmation.confirmationId) ?? []).some(
    (other) => other !== drop && (drop.id === undefined || other.id !== drop.id),
  );
}

/**
 * The confirmation that speaks for one pub's drops: the most recently minted
 * live one whose pair is still present. A newer agreed price therefore replaces
 * an older confirmation before its window runs out (captain, 22 Nov 2026), and
 * the older record stays on its rows without speaking.
 */
export function standingConfirmation(
  drops: readonly ConfirmationDrop[],
  now: number = Date.now(),
): PintDropConfirmation | null {
  const index = confirmationPartnerIndex(drops, now);
  let best: PintDropConfirmation | null = null;
  let bestAt = Number.NEGATIVE_INFINITY;
  for (const drop of drops) {
    if (!isPintPriced(drop) || !confirmationIsLive(drop.confirmation, now)) continue;
    if (!confirmationPairPresent(drop, drops, now, index)) continue;
    const at = Date.parse(drop.createdAt);
    if (!Number.isFinite(at) || at > now || at <= bestAt) continue;
    best = drop.confirmation as PintDropConfirmation;
    bestAt = at;
  }
  return best;
}
