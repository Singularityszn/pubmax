import { DAY_MS } from "@/lib/dayMs";
import { londonDayKey } from "@/lib/londonHour";
import { ANON_HANDLE_LABEL } from "@/lib/pintDropShared";
import type { OperatorTableRequest } from "@/lib/tableRequests";
import type { VisitReportDTO } from "@/lib/visitReports";

type Request = Pick<OperatorTableRequest, "date" | "partySize">;
const signals = { serviceWait: "long", noise: "had-to-shout", seating: "standing" } as const;
type Topic = keyof typeof signals;
type Report = Pick<VisitReportDTO, "visitedAt" | "handle" | Topic>;
const MIN_ANSWERS = 5;

function summarise(reports: readonly Report[], topic: Topic) {
  const latest = new Map<string, Report>();
  for (const report of reports) {
    if (!report[topic] || !report.handle || report.handle === ANON_HANDLE_LABEL) continue;
    const previous = latest.get(report.handle);
    if (!previous || report.visitedAt > previous.visitedAt) latest.set(report.handle, report);
  }
  if (latest.size < MIN_ANSWERS) return [];
  const count = [...latest.values()].filter((report) => report[topic] === signals[topic]).length;
  return [{ topic, answers: latest.size, count }];
}

/** Inputs come from the verified inbox and visible Visit Reports for the same venue.
 * A missing read is distinct from an empty one. No guest details leave this projection. */
export function operatorBrief(requests: readonly Request[] | null, reports: readonly Report[] | null, now: number) {
  const today = londonDayKey(now);
  // Move calendar labels in UTC so British clock changes cannot skip or repeat a date.
  const day = (offset: number) => new Date(Date.parse(today) + offset * DAY_MS).toISOString().slice(0, 10);
  const first = day(-27);
  const recent = reports?.filter(({ visitedAt }) => visitedAt >= first && visitedAt <= today);
  const days = requests && Array.from({ length: 7 }, (_, index) => {
    const date = day(index);
    const rows = requests.filter((row) => row.date === date);
    return { date, requests: rows.length, seats: rows.reduce((sum, row) => sum + row.partySize, 0) };
  });
  const feedback = recent
    ? (Object.keys(signals) as Topic[]).flatMap((topic) => summarise(recent, topic))
    : null;
  return { days, feedback };
}

export type OperatorBrief = ReturnType<typeof operatorBrief>;
