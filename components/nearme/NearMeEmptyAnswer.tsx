import { RotateCw } from "lucide-react";

import { ReadyButton } from "@/components/ui/ready-button";
import { LAST_ORDERS_FILTER_FAILED } from "@/lib/lastOrdersList";
import type { NearMeFilterRead } from "@/lib/nearMeFilteredPints";

/** What the sheet may say about the map's filters while they hide pubs. */
export type NearMeFilterView = {
  /** True when only the pubs the map has loaded could be checked. */
  loadedOnly: boolean;
  read: NearMeFilterRead;
  onClear: () => void;
};

/** A filter that only loaded pubs can answer says nothing about the rest of the city. */
export const NEAR_ME_LOADED_ONLY_NOTE = "We've only checked pubs loaded on the map. There could be others.";

const READING = {
  hours: "Checking which pubs are still open…",
  drinks: "Checking drink prices…",
} as const;

/**
 * Why a filtered or unread answer lists no pub. A read that is still running or
 * that failed never reads as "nothing matches".
 */
export default function NearMeEmptyAnswer({ place, filter, onRetry }: {
  /** "near you" or "around Camden". */
  place: string;
  filter: NearMeFilterView | null;
  /** Set when the price list itself could not be read. */
  onRetry: (() => void) | null;
}) {
  const read = filter?.read ?? null;
  if (read?.state === "reading") {
    return (
      <div className="nmnStatus" role="status">
        <span className="nmnSpinner" aria-hidden="true" />
        {READING[read.of]}
      </div>
    );
  }
  const unread = read?.state === "failed";
  return (
    <div className="nmnStatus nmnStatusFail" role="status">
      <p>
        {unread
          ? read.of === "hours" ? LAST_ORDERS_FILTER_FAILED : "We could not read the drink prices just now."
          : onRetry ? `We could not read the pint prices ${place} just now.`
            : `No recent pint prices ${place} match your filters.`}
      </p>
      {filter?.loadedOnly && !unread && !onRetry ? <p>{NEAR_ME_LOADED_ONLY_NOTE}</p> : null}
      {onRetry && !unread ? (
        <ReadyButton type="button" className="nmnRetry nmnRetryGhost" onClick={onRetry}>
          <RotateCw size={16} aria-hidden="true" /> Try again
        </ReadyButton>
      ) : filter ? (
        <ReadyButton type="button" className="nmnRetry nmnRetryGhost" onClick={filter.onClear}>
          Clear filters
        </ReadyButton>
      ) : null}
    </div>
  );
}
