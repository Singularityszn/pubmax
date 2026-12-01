import { CalendarDays } from "lucide-react";

import { latestDiaryVisitedOn, longestDiaryVisitStreak, type DiaryEntryDTO } from "@/lib/diary";

const dateRange = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
});

export default function DiaryVisitStreak({ entries }: { entries: DiaryEntryDTO[] }) {
  const streak = longestDiaryVisitStreak(entries, latestDiaryVisitedOn());
  if (!streak) return null;

  const first = new Date(`${streak.firstVisit}T00:00:00Z`);
  const last = new Date(`${streak.lastVisit}T00:00:00Z`);
  return (
    <section className="diaryStreak" aria-labelledby="diary-streak-title">
      <CalendarDays aria-hidden="true" size={24} />
      <div>
        <h3 id="diary-streak-title">Longest visit streak</h3>
        <p className="diaryStreak__count"><strong>{streak.weeks}</strong> weeks running</p>
        <p className="diaryStreak__dates">{dateRange.formatRange(first, last)}</p>
      </div>
    </section>
  );
}
