import { DAY_MS } from "@/lib/dayMs";

/**
 * How long a drinker's report counts as recent when we decide whether to ask
 * for a newer price, to say that a price changed, or whether two reports can
 * dispute each other. It never hides a price, because a price does not age
 * out.
 */
export const PRICE_ASK_WINDOW_MS = 30 * DAY_MS;

/** Is this report recent enough that we do not ask for a newer one? */
export function isRecentReport(report: { submittedAt: number }, now: number = Date.now()): boolean {
  if (!Number.isFinite(report.submittedAt) || report.submittedAt > now) return false;
  return now - report.submittedAt <= PRICE_ASK_WINDOW_MS;
}
