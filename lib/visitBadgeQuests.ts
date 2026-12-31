import type { BadgeProgress, ProfileDrop } from "@/lib/profiles";
import { badgeVisitTally, type BadgeVisits } from "@/lib/visitBadges";

// The "regular → local legend" ladder counts prices shared, never pints drunk.
const REGULAR_THRESHOLD = 25;
const LOCAL_LEGEND_THRESHOLD = 100;

type VisitLadder = {
  /** Every priced pub visit. */
  visits: number;
  /** Pints logged before the change, the count the old badges read. */
  pintsBefore: number;
  /** The badge threshold those pints had reached: 0, 25 or 100. */
  kept: number;
  /** Where the ladder stands: a kept badge is a floor under old visits, never added to them. */
  total: number;
};

/** The complete history when the read carried it, else the drops in hand. */
function visitLadder(drops: readonly ProfileDrop[], complete?: BadgeVisits): VisitLadder {
  const tally = badgeVisitTally();
  if (!complete) tally.add(drops);
  const { pintsBefore, visitsBefore, visitsSince } = complete ?? tally.result();
  const kept = [LOCAL_LEGEND_THRESHOLD, REGULAR_THRESHOLD].find((threshold) => pintsBefore >= threshold) ?? 0;
  return {
    visits: visitsBefore + visitsSince,
    pintsBefore,
    kept,
    total: Math.max(kept, visitsBefore) + visitsSince,
  };
}

function visitBadgeDescription(count: VisitLadder, threshold: number): string {
  if (count.pintsBefore >= threshold && count.visits < threshold) {
    return `Logged ${threshold}+ pints before 25 December 2026.`;
  }
  if (count.total >= threshold && count.visits < threshold) {
    return `Reached ${threshold}: ${count.kept} from Regular, the rest from visits where you logged a price.`;
  }
  return `Logged prices on ${threshold} pub visits.`;
}

function visitBadgeProgress(count: VisitLadder, threshold: number, badge: string) {
  const current = Math.min(count.total, threshold);
  return {
    current,
    target: threshold,
    label: count.total > count.visits
      ? `${current} of ${threshold} to ${badge}, with ${count.kept} from Regular`
      : `${current} of ${threshold} visits with a price to ${badge}`,
  };
}

export function visitBadgeQuests(drops: readonly ProfileDrop[], complete?: BadgeVisits): BadgeProgress[] {
  const count = visitLadder(drops, complete);
  return [
    { id: "regular", label: "Regular", threshold: REGULAR_THRESHOLD },
    { id: "local-legend", label: "Local Legend", threshold: LOCAL_LEGEND_THRESHOLD },
  ].map(({ id, label, threshold }) => ({
    badge: { id, label, description: visitBadgeDescription(count, threshold), earned: count.total >= threshold },
    ...visitBadgeProgress(count, threshold, label),
  }));
}

// Binary badges have no partial progress. The smaller visit threshold is always nearer.
export function startedVisitQuests(drops: readonly ProfileDrop[], complete?: BadgeVisits): BadgeProgress[] {
  return visitBadgeQuests(drops, complete).filter((quest) => !quest.badge.earned && quest.current > 0);
}
