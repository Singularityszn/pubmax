import { londonMsSinceMidnight } from "@/lib/londonHour";

export type ReadWindow = { from: string; until: string };

/** Diary days and stored instants use the same half-open London month. */
export function londonMonthWindow(month: string): { days: ReadWindow; instants: ReadWindow } {
  const start = new Date(`${month}-01T00:00:00Z`);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1);
  const midnight = (day: Date) => new Date(day.getTime() - londonMsSinceMidnight(day)).toISOString();
  return {
    days: { from: start.toISOString().slice(0, 10), until: end.toISOString().slice(0, 10) },
    instants: { from: midnight(start), until: midnight(end) },
  };
}

export function instantInWindow(iso: string, window?: ReadWindow): boolean {
  if (!window) return true;
  const at = Date.parse(iso);
  return at >= Date.parse(window.from) && at < Date.parse(window.until);
}
