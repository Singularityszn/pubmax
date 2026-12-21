import { RotateCw } from "lucide-react";
import type { MouseEvent } from "react";

import { ReadyButton } from "@/components/ui/ready-button";
import { LAST_ORDERS_FILTER_FAILED } from "@/lib/lastOrdersList";
import type { NearMeFilterRead } from "@/lib/nearMeFilteredPints";

export type PressHandler = (event: MouseEvent<HTMLElement>) => void;

/** What the sheet may say about the map's filters while they hide pubs. */
export type NearMeFilterView = {
  /** True when only the pubs the map has loaded could be checked. */
  loadedOnly: boolean;
  read: NearMeFilterRead;
  onClear: () => void;
};

/** A filter that only loaded pubs can answer says nothing about the rest of the city. */
const NEAR_ME_LOADED_ONLY_NOTE = "We've only checked pubs loaded on the map. There could be others.";

const READING = {
  hours: "Checking which pubs are still open…",
  drinks: "Checking drink prices…",
} as const;

const unreadLine = (of: "hours" | "drinks") =>
  of === "hours" ? LAST_ORDERS_FILTER_FAILED : "We could not read the drink prices just now.";

/** Over a list of pubs: which of them the filters could check. */
export function NearMeFilterNote({ filter }: { filter: NearMeFilterView | null }) {
  if (filter?.read) {
    const { of, state } = filter.read;
    return (
      <p className="nmnSub">
        {state === "failed" ? unreadLine(of) : READING[of]} These pubs might not match your filters.
      </p>
    );
  }
  return filter?.loadedOnly ? <p className="nmnSub">{NEAR_ME_LOADED_ONLY_NOTE}</p> : null;
}

/**
 * Why a filtered or unread answer lists no pub. A read that is still running or
 * that failed never reads as "nothing matches".
 */
export default function NearMeEmptyAnswer({ place, filter, onRetry, onClear }: {
  /** "near you" or "around Camden". */
  place: string;
  filter: NearMeFilterView | null;
  /** Set when the price list itself could not be read. */
  onRetry: PressHandler | null;
  onClear: PressHandler;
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
          ? unreadLine(read.of)
          : onRetry ? `We could not read the pint prices ${place} just now.`
            : `No recent pint prices ${place} match your filters.`}
      </p>
      {filter?.loadedOnly && !unread && !onRetry ? <p>{NEAR_ME_LOADED_ONLY_NOTE}</p> : null}
      {onRetry && !unread ? (
        <ReadyButton type="button" className="nmnRetry nmnRetryGhost" onClick={onRetry}>
          <RotateCw size={16} aria-hidden="true" /> Try again
        </ReadyButton>
      ) : filter ? (
        <ReadyButton type="button" className="nmnRetry nmnRetryGhost" onClick={onClear}>
          Clear filters
        </ReadyButton>
      ) : null}
    </div>
  );
}

/**
 * The index would not answer.
 *
 * NOT the coverage card: that one says "We haven't mapped pubs in {area} yet"
 * and offers a form asking us to map it, which over a borough we have mapped
 * for a year is a claim about the AREA made from a fact about US (PlanAstra,
 * section 2.4). This says what happened and offers the one thing that helps.
 */
export function NearMeReadUnavailable({
  areaLabel,
  onRetry,
}: {
  areaLabel: string;
  onRetry: PressHandler;
}) {
  return (
    <div className="nmnStatus nmnStatusFail" role="status">
      <p>We could not read the pub list for {areaLabel} just now.</p>
      <ReadyButton type="button" className="nmnRetry nmnRetryGhost" onClick={onRetry}>
        <RotateCw size={16} aria-hidden="true" /> Try again
      </ReadyButton>
    </div>
  );
}
