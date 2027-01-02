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
    const rail = row.current;
    const chip = rail?.querySelector<HTMLElement>("[aria-pressed=true]");
    if (!rail || !chip) return;
    // Runs once at the start, then when the screen or the text changes size.
    const size = new ResizeObserver(() => {
      const start = chip.offsetLeft - rail.offsetLeft;
      const hidden = start < rail.scrollLeft || start + chip.offsetWidth > rail.scrollLeft + rail.clientWidth;
      if (hidden) rail.scrollLeft = start - (rail.clientWidth - chip.offsetWidth) / 2;
    });
    size.observe(rail);
    size.observe(chip);
    return () => size.disconnect();
  }, [day]);
  return <div ref={row} className="vibesCategories vibesDays" role="group" aria-label="Day">
    {outDates(now).map((date, offset) => <Chip key={date} variant="category" aria-pressed={offset === 0 ? day === null : day === date}
      onClick={() => onDay(offset === 0 ? null : date)}>{outDateLabel(date, now)}</Chip>)}
  </div>;
}
