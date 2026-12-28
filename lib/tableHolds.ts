// The area a pub keeps for a table request it said yes to, and for how long.
// PURE: the write is `hold` in lib/tableRequestsStore.ts and the one route is
// app/api/business/holds/route.ts.
//
// Nothing stores the end of a hold and nothing runs to release one. The end is
// worked out from the request's own day and time each time it is read, so an
// area returns to its own state the moment the stay is over.
//
// A hold is the pub's note of its own floor. It is never a booking, a deposit
// or a card hold, and the guest is told nothing.

import { londonDayKey } from "@/lib/londonHour";
import { londonClockInstant } from "@/lib/londonWallTime";
import type { OperatorProposal } from "@/lib/operatorProposals";
import { screeningKickoff } from "@/lib/sport/matchDay";
import type { OperatorTableRequest, TableRequestOutcome } from "@/lib/tableRequests";

/** A group keeps its area this long from the time it asked for. */
const STAY_MINUTES = 120;
/** A table that is in while the pub shows a match stays longer. */
const MATCH_STAY_MINUTES = 180;
/** Kick-off to full time: two halves, the break and added time. */
const MATCH_MINUTES = 120;

/** Both ends in epoch milliseconds. */
type TableHold = { from: number; until: number };
type ShownMatch = TableHold & { title: string };

/** An earlier request has ended even if the pub shows a match. */
export function earliestHoldDay(now: number): string {
  return londonDayKey(now - MATCH_STAY_MINUTES * 60_000);
}

/** The stay for a London day and clock time. Null when either is not usable. */
export function tableHold(date: string, time: string, match: boolean): TableHold | null {
  const from = londonClockInstant(date, time);
  return from === null ? null : { from, until: from + (match ? MATCH_STAY_MINUTES : STAY_MINUTES) * 60_000 };
}

/** The pub still expects the group: it said yes, and has not said they did not come. */
export function keepsArea(outcome: TableRequestOutcome | null): boolean {
  return outcome === "accepted" || outcome === "came";
}

/** The matches a pub has said it shows, each from kick-off to full time. One with no readable kick-off is left out. */
export function matchesShown(published: readonly Pick<OperatorProposal, "type" | "payload">[]): ShownMatch[] {
  return published.flatMap(({ type, payload }): ShownMatch[] => {
    if (type !== "event" || !payload.screening || !payload.onDate || !payload.title || !payload.startsAt) return [];
    const from = screeningKickoff(payload.onDate, payload.startsAt);
    return from === null ? [] : [{ title: payload.title, from, until: from + MATCH_MINUTES * 60_000 }];
  });
}

/** The match a table is in for: its usual stay and the match share some time. Two at once read as one line. */
export function matchAtTable(date: string, time: string, matches: readonly ShownMatch[]): string | null {
  const stay = tableHold(date, time, false);
  if (!stay) return null;
  const titles = new Set(matches.filter((match) => match.from < stay.until && stay.from < match.until).map((match) => match.title));
  return titles.size ? [...titles].join(", ") : null;
}

/** The stay of a request that keeps an area. Null with no area, and once the stay is over. */
export function activeHold(request: OperatorTableRequest, now: number): TableHold | null {
  const hold = request.areaId && keepsArea(request.outcome) ? tableHold(request.date, request.time, request.fixture !== null) : null;
  return hold && hold.until > now ? hold : null;
}

export type AreaHold = TableHold & { requestId: string; areaId: string; name: string; partySize: number; confirmedOuting?: boolean };

/** The areas a pub is keeping, now or later before `end`. Soonest first. A hold whose stay is over is gone. */
export function areaHolds(requests: readonly OperatorTableRequest[], now: number, end: number): AreaHold[] {
  return requests
    .flatMap((request): AreaHold[] => {
      const hold = activeHold(request, now);
      return hold && hold.from < end
        ? [{ ...hold, requestId: request.id, areaId: request.areaId!, name: request.name, partySize: request.partySize }]
        : [];
    })
    .sort((left, right) => left.from - right.from);
}
