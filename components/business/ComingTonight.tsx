"use client";

import { useBusinessRead } from "@/components/business/useBusinessRead";
import type { TableInbox } from "@/components/business/useTableInbox";
import { Button } from "@/components/ui/button";
import { isTonight, type TonightRead } from "@/lib/businessTonight";
import { activeHold } from "@/lib/tableHolds";
import type { VenueArea } from "@/lib/venueAreas";
import { londonClockLabel } from "@/lib/londonHour";
import { formatSummonTime } from "@/lib/summonMates";
import { TABLE_REQUESTS_LIVE } from "@/lib/tableRequests";

const REFRESH_MS = 60_000;


type Row = { key: string; time: string; when: string; who: string; how: string; match?: string | null };

/** The small hours belong to the night before, so they sort last. */
const order = (time: string) => (time < "04:00" ? `2${time}` : `1${time}`);

function people(count: number): string {
  return count === 1 ? "1 person" : `${count} people`;
}

/** Tonight's groups: tables the pub said yes to, and Plans with a stop here. A Plan gives a head count and a time, never a name. */
export default function ComingTonight({ venueId, inbox, areas }: { venueId: string; inbox: TableInbox; areas: readonly VenueArea[] }) {
  const { data, failed, refresh } = useBusinessRead<TonightRead>(`/api/business/tonight?venueId=${encodeURIComponent(venueId)}`, REFRESH_MS);
  // Before the first read there is no request to place, so the clock at zero is never used.
  const tables = inbox.requests
    .filter((request) => request.outcome === "accepted" && isTonight(request.date, request.time, inbox.at))
    .map((request): Row => {
      const area = areas.find((row) => row.id === request.areaId);
      const stay = area ? activeHold(request, inbox.at) : null;
      return {
        key: request.id,
        time: request.time,
        when: formatSummonTime(request.time),
        who: `${request.name}, ${people(request.partySize)}`,
        how: area && stay ? `${area.name}, held until ${formatSummonTime(londonClockLabel(stay.until))}` : "A table you said yes to",
        match: request.fixture,
      };
    });
  const plans = (data?.plans ?? []).map((plan, index): Row => {
    const time = londonClockLabel(new Date(plan.startsAt));
    return {
      key: `plan-${index}`,
      time,
      when: `${plan.stop === 1 ? "" : "After "}${formatSummonTime(time)}`,
      who: people(plan.people),
      how: plan.stop === 1 ? "A plan that starts with you" : `A plan. You are stop ${plan.stop}.`,
    };
  });
  const rows = [...tables, ...plans].sort((left, right) => order(left.time).localeCompare(order(right.time)));
  const checked = data !== null && inbox.data !== null;

  return (
    <section className="businessComing" aria-labelledby="business-coming">
      <h2 id="business-coming">Coming tonight</h2>
      {rows.length > 0 ? (
        <ul>
          {rows.map((row) => (
            <li key={row.key}>
              <p className="businessWhen"><strong>{row.when}</strong></p>
              <div>
                <p className="businessWho">{row.who}</p>
                <p>{row.how}</p>
                {row.match ? <p>{row.match}</p> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : checked ? <p>{TABLE_REQUESTS_LIVE ? "Nobody yet. Tables you say yes to and plans with a stop at your pub show here." : "Nobody yet. Plans with a stop at your pub show here."}</p>
        : !failed ? <p role="status">Checking tonight…</p> : null}
      {failed ? (
        <div className="businessRetry" role="status">
          <p>We could not check tonight’s plans just now.</p>
          <Button shape="pill" type="button" variant="secondary" size="sm" onClick={refresh}>Try again</Button>
        </div>
      ) : null}
    </section>
  );
}
