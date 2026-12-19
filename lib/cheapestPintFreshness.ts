export const CHEAPEST_PINT_WINDOW_MONTHS = 12;

/** Compare observation days with the inclusive window ending on this London day. */
export function recentCheapestPintPrice(today: string) {
  const cutoff = new Date(`${today}T00:00:00Z`);
  const dayOfMonth = cutoff.getUTCDate();
  cutoff.setUTCMonth(cutoff.getUTCMonth() - CHEAPEST_PINT_WINDOW_MONTHS);
  if (cutoff.getUTCDate() !== dayOfMonth) cutoff.setUTCDate(0);
  const firstDay = cutoff.toISOString().slice(0, 10);

  return (observedAt: string | null | undefined): boolean => {
    if (!observedAt) return false;
    const day = observedAt.slice(0, 10);
    if (day < firstDay || day > today || !Number.isFinite(Date.parse(observedAt))) return false;
    const date = new Date(`${day}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
  };
}
