"use client";

import { useId, useMemo } from "react";

import { cheaperNowRows, type CheaperNowSignals } from "@/lib/cheaperNow";
import { cheaperNowLine } from "@/lib/priceFall";

import "./cheaperNow.css";

/** The word a pub-list row wears when its pint is cheaper now. */
export function CheaperNowMark({ signals, venueId }: { signals: CheaperNowSignals | null; venueId: string }) {
  return signals?.get(venueId)?.priceFall ? <span className="cheaperNowMark">Cheaper now</span> : null;
}

/**
 * Up to five pubs in the city whose pint got cheaper, newest first. It draws
 * nothing when no pub has a claim, so a city with no prices shows no list.
 */
export default function CheaperNowList({
  venues,
  signals,
  onSelectVenue,
  onPrefetchVenue,
}: {
  venues: readonly { id: string; name: string }[];
  signals: CheaperNowSignals | null;
  onSelectVenue: (id: string) => void;
  onPrefetchVenue?: (id: string) => void;
}) {
  const titleId = useId();
  const rows = useMemo(() => cheaperNowRows(venues, signals), [venues, signals]);
  if (rows.length === 0) return null;
  return (
    <section className="cheaperNow" aria-labelledby={titleId}>
      <h3 className="cheaperNowTitle" id={titleId}>Cheaper now</h3>
      <ul className="cheaperNowRows">
        {rows.map((row) => (
          <li key={row.venueId}>
            <button
              type="button"
              className="cheaperNowRow"
              data-venue-id={row.venueId}
              onClick={() => onSelectVenue(row.venueId)}
              onPointerEnter={() => onPrefetchVenue?.(row.venueId)}
              onFocus={() => onPrefetchVenue?.(row.venueId)}
            >
              <span className="cheaperNowName">{row.name}</span>
              <span className="cheaperNowDetail">
                <span className="cheaperNowLine">{cheaperNowLine(row)}</span>
                <span className="cheaperNowDrink">{row.drink}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
