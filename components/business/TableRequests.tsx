"use client";

import { useBusinessRead } from "@/components/business/useBusinessRead";
import { Button } from "@/components/ui/button";
import type { OperatorBrief } from "@/lib/operatorBrief";
import { formatSummonTime } from "@/lib/summonMates";
import type { OperatorTableRequest } from "@/lib/tableRequests";

const REFRESH_MS = 20_000;

const requestDay = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

type Inbox = { status: "ready" | "degraded"; requests: OperatorTableRequest[]; brief?: OperatorBrief };

export default function TableRequests({ venueId }: { venueId: string }) {
  const { data, failed, refresh } = useBusinessRead<Inbox>(
    `/api/table-requests?venueId=${encodeURIComponent(venueId)}`, REFRESH_MS);
  const today = data?.brief?.days?.[0]?.date ?? "";
  const ready = data?.status === "ready";
  const coming = (data?.requests ?? [])
    .filter((request) => request.date >= today)
    .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
  return (
    <section className="businessRequests" aria-labelledby="business-requests">
      <h2 id="business-requests">Table requests</h2>
      {coming.length > 0 ? (
        <ul>
          {coming.map((request) => <RequestRow key={request.id} request={request} />)}
        </ul>
      ) : ready ? <p>None waiting. New ones show here and come to your email.</p>
        : !failed && !data ? <p role="status">Loading your table requests…</p> : null}
      {failed || (data && !ready) ? (
        <div className="businessRetry" role="status">
          <p>We could not check for new table requests just now.</p>
          <Button shape="pill" type="button" variant="secondary" size="sm" onClick={refresh}>Try again</Button>
        </div>
      ) : null}
    </section>
  );
}

function RequestRow({ request }: { request: OperatorTableRequest }) {
  const email = request.contactKind === "email";
  return (
    <li>
      <p className="businessWhen">
        <strong>{requestDay.format(new Date(request.date))}</strong> <span>{formatSummonTime(request.time)}</span>
      </p>
      <div>
        <p className="businessWho">{request.name}, {request.partySize} people</p>
        {request.note ? <p>{request.note}</p> : null}
      </div>
      <Button shape="pill" asChild variant="secondary">
        <a href={`${email ? "mailto" : "tel"}:${request.contactValue}`}>{email ? "Email" : "Ring"} {request.name}</a>
      </Button>
    </li>
  );
}
