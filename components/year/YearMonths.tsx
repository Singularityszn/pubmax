"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";

import type { YearRead } from "@/components/year/useYearRecords";
import { MONTHS } from "@/lib/palYear";
import type { YearMonth } from "@/lib/yearJourney";

const MAX_NAMES = 4;

function counted(count: number, one: string, many: string): string[] {
  return count > 0 ? [`${count} ${count === 1 ? one : many}`] : [];
}

function summary(month: YearMonth, through: number): string {
  if (month.month > through) return "Not here yet.";
  const parts = [
    ...counted(month.visits, "pub visit", "pub visits"),
    ...counted(month.drinks, "drink logged", "drinks logged"),
    ...counted(month.kept, "night kept", "nights kept"),
  ];
  return parts.length > 0 ? parts.join(" · ") : "A quiet one. Nothing recorded.";
}

/** Twelve bars to drag across, tap, or walk with the arrow keys. One tab stop. */
export default function YearMonths({ journey: { months, through }, names }: Pick<YearRead, "journey" | "names">) {
  const records = (month: YearMonth) => month.visits + month.drinks;
  const most = Math.max(1, ...months.map(records));
  const [picked, setPicked] = useState(() => months.reduce((best, month, index) => (records(month) > records(months[best]!) ? index : best), 0));
  const month = months[picked]!;

  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (event.type === "pointermove" && event.buttons === 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    setPicked(Math.min(11, Math.max(0, Math.floor((event.clientX - box.left) / box.width * 12))));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const to = { ArrowLeft: picked - 1, ArrowRight: picked + 1, Home: 0, End: 11 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const next = Math.min(11, Math.max(0, to));
    setPicked(next);
    event.currentTarget.querySelectorAll("button")[next]?.focus();
  };
  const pubs = month.pubIds.flatMap((id) => names[id] ?? []);

  return (
    <>
      <div className="yearMonths" role="group" aria-label="Months of your year"
        onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); drag(event); }} onPointerMove={drag} onKeyDown={onKeyDown}>
        {months.map((entry, index) => (
          <button key={entry.month} type="button" tabIndex={index === picked ? 0 : -1} aria-pressed={index === picked}
            aria-label={`${MONTHS[index]}: ${summary(entry, through)}`} onClick={() => setPicked(index)}>
            <i style={{ blockSize: `${records(entry) > 0 ? 12 + records(entry) / most * 88 : 4}%` }} />
            <span>{MONTHS[index]![0]}</span>
          </button>
        ))}
      </div>
      <div className="yearMonth" aria-live="polite">
        <h4>{MONTHS[picked]}</h4>
        <p>{summary(month, through)}</p>
        {pubs.length > 0 ? (
          <ul>
            {pubs.slice(0, MAX_NAMES).map((name, index) => <li key={`${name}-${index}`}>{name}</li>)}
            {pubs.length > MAX_NAMES ? <li>{pubs.length - MAX_NAMES} more</li> : null}
          </ul>
        ) : null}
      </div>
    </>
  );
}
