"use client";

import { useEffect, useRef } from "react";

import { Chip } from "@/components/ui/chip";
import { outDateLabel, outDates } from "@/lib/out/days";
import type { OutDate } from "@/lib/out/types";

/** Tonight and each of the next seven nights, on one line that scrolls. */
export default function VibesDays({ day, now, onDay }: {
  day: OutDate | null; now: number; onDay: (day: OutDate | null) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const chip = row.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!row.current || !chip) return;
    const start = chip.offsetLeft - row.current.offsetLeft;
    const hidden = start < row.current.scrollLeft || start + chip.offsetWidth > row.current.scrollLeft + row.current.clientWidth;
    if (hidden) row.current.scrollLeft = start - (row.current.clientWidth - chip.offsetWidth) / 2;
  }, [day]);
  return <div ref={row} className="vibesCategories vibesDays" role="group" aria-label="Day">
    {outDates(now).map((date, offset) => <Chip key={date} variant="category" aria-pressed={offset === 0 ? day === null : day === date}
      onClick={() => onDay(offset === 0 ? null : date)}>{outDateLabel(date, now)}</Chip>)}
  </div>;
}
