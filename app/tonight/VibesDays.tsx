"use client";

import { Chip } from "@/components/ui/chip";
import { outDateLabel, outDates } from "@/lib/out/days";
import type { OutDate } from "@/lib/out/types";
import { useChosenChipInView } from "./useChosenChipInView";

/** Tonight and each of the next seven nights, on one line that scrolls. */
export default function VibesDays({ day, now, onDay }: {
  day: OutDate | null; now: number; onDay: (day: OutDate | null) => void;
}) {
  const row = useChosenChipInView<HTMLDivElement>(day ?? "");
  return <div ref={row} className="vibesCategories vibesDays" role="group" aria-label="Day">
    {outDates(now).map((date, offset) => <Chip key={date} variant="category" aria-pressed={offset === 0 ? day === null : day === date}
      onClick={() => onDay(offset === 0 ? null : date)}>{outDateLabel(date, now)}</Chip>)}
  </div>;
}
