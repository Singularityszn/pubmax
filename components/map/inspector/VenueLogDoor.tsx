"use client";

import { useId } from "react";

import { ACTION_CARD_CORAL_CLASS } from "@/lib/venueActionCard";
import { LOG_WHAT_YOU_PAID_LABEL } from "@/lib/venuePlanDoor";

import "./venueLogDoor.css";

const LABEL_WORDS = LOG_WHAT_YOU_PAID_LABEL.split(" ");
const LABEL_HALVES = [LABEL_WORDS.slice(0, 2).join(" "), LABEL_WORDS.slice(2).join(" ")] as const;

/**
 * The card's coral when the pub has no drinker price from the last 30 days
 * (lib/venuePlanDoor.ts, `venueSheetDoors`). It opens the Pint Drop composer,
 * the same one /map?log=1 opens. The glass fills as the button is pressed.
 */
export default function VenueLogDoor({
  venueName,
  onLog,
  shortLabel = false,
}: {
  venueName: string;
  onLog?: () => void;
  shortLabel?: boolean;
}) {
  const clipId = useId();
  return (
    <button
      type="button"
      className={`${ACTION_CARD_CORAL_CLASS} venueLogDoor`}
      data-log-door=""
      aria-label={`${shortLabel ? "Log a price" : LOG_WHAT_YOU_PAID_LABEL} at ${venueName}`}
      disabled={!onLog}
      onClick={onLog}
    >
      <svg className="venueLogDoorGlass" viewBox="0 0 20 24" aria-hidden="true" focusable="false">
        <defs>
          <clipPath id={clipId}>
            <path d="M3.6 3h12.8l-1.5 18H5.1z" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <rect className="venueLogDoorBeer" x="0" y="3" width="20" height="21" />
        </g>
        <path className="venueLogDoorOutline" d="M3 2h14l-1.6 20H4.6z" />
      </svg>
      {shortLabel ? <span>Log a price</span> : <><span>{LABEL_HALVES[0]}</span> <span>{LABEL_HALVES[1]}</span></>}
    </button>
  );
}
