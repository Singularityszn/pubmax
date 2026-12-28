import { londonMsSinceMidnight } from "@/lib/londonHour";

export function clockTime(query: string, now: number) {
  if (/\bnow\b/i.test(query)) {
    const minutes = Math.floor(londonMsSinceMidnight(new Date(now)) / 60000);
    return [Math.floor(minutes / 60), minutes % 60].map((n) => String(n).padStart(2, "0")).join(":");
  }
  const match = query.match(/\bat\s+(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?\b/i);
  if (!match || (!match[2] && !match[3])) return null;
  const hour = Number(match[1]);
  if (match[3] ? hour < 1 || hour > 12 : hour > 23) return null;
  const h = match[3] ? hour % 12 + (match[3].toLowerCase() === "pm" ? 12 : 0) : hour;
  return `${String(h).padStart(2, "0")}:${match[2] ?? "00"}`;
}
