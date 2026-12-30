"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { authedActionFetch } from "@/lib/authedFetch";
import type { OperatorBrief } from "@/lib/operatorBrief";
import {
  TABLE_REQUEST_OPERATOR_HEADING,
  tableRequestDayLabel,
  type OperatorTableRequest,
} from "@/lib/tableRequests";

type Inbox = {
  floor?: { open: boolean } | null;
  requests: OperatorTableRequest[];
  brief?: OperatorBrief;
  status: "ready" | "degraded";
};

const shortDay = new Intl.DateTimeFormat("en-GB", {
  weekday: "short", day: "numeric", month: "short", timeZone: "Europe/London",
});

const feedbackLabels = {
  serviceWait: "Long wait at the bar",
  noise: "Had to shout",
  seating: "Standing room only",
};

function VisitFeedback({ feedback }: Pick<OperatorBrief, "feedback">) {
  return (
    <section className="operatorFeedback" aria-label="Visit feedback">
      <h4 className="operatorRailRequestsHeading">Last 28 days of visits</h4>
      {feedback === null ? <p className="operatorRailBody">Visit reports are unavailable.</p>
        : feedback.length === 0 ? (
          <p className="operatorRailBody">A topic appears once five people have answered it.</p>
        ) : (
          <>
            <dl className="operatorFeedbackRows">
              {feedback.map(({ topic, answers, count }) => (
                <div key={topic}><dt>{feedbackLabels[topic]}</dt><dd>{count} of {answers}</dd></div>
              ))}
            </dl>
            <p className="operatorRailBody">Each topic shows the latest answer from at least five different people.</p>
          </>
        )}
    </section>
  );
}

function InboxView({ requests, brief, status, floor }: Inbox) {
  const [selected, setSelected] = useState<string | null>(null);
  const days = brief?.days;
  const total = days?.reduce((sum, day) => sum + day.seats, 0) ?? 0;
  const count = days?.reduce((sum, day) => sum + day.requests, 0) ?? 0;
  const rows = selected
    ? requests.filter((row) => row.date === selected).sort((a, b) => a.time.localeCompare(b.time))
    : requests;
  return (
    <>
      {brief ? <VisitFeedback feedback={brief.feedback} /> : null}
      {status !== "ready" ? (
        <p className="operatorRailBody" role="status">We could not load your table requests just now.</p>
      ) : requests.length === 0 ? (
        <p className="operatorRailBody">
          {floor?.open
            ? "No table requests yet. Each one also comes to your email."
            : "You can take table requests from Tonight in your business account."}
        </p>
      ) : (
        <>
          {days && days.length > 0 ? (
            <div className="operatorDemand">
              <h4 className="operatorRailRequestsHeading">{TABLE_REQUEST_OPERATOR_HEADING} · Next 7 days</h4>
              <p className="operatorDemandTotal">{count} {count === 1 ? "request" : "requests"} · {total} seats requested</p>
              <p className="operatorRailBody">From your latest {requests.length === 1 ? "enquiry" : `${requests.length} enquiries`}. Confirm tables in Tonight.</p>
              {count > 0 ? (
                <div className="operatorDayChoices" role="group" aria-label="Filter by requested date">
                  <Chip aria-pressed={!selected} onClick={() => setSelected(null)}>All enquiries</Chip>
                  {days.filter((day) => day.requests > 0).map(({ date, seats }) => (
                    <Chip key={date} aria-pressed={selected === date}
                      aria-label={`${tableRequestDayLabel(date)}, ${seats} seats requested`}
                      onClick={() => setSelected(selected === date ? null : date)}>
                      {shortDay.format(new Date(date))}
                      <strong>{seats} seats</strong>
                    </Chip>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
          <h4 className="operatorRailRequestsHeading" aria-live="polite">
            {selected ? tableRequestDayLabel(selected) : "Latest enquiries"} ({rows.length})
          </h4>
          <ul className="operatorRailRequestList">
            {rows.map((request) => (
              <li key={request.id} className="operatorRailRequest">
                <p className="operatorRailRequestLine">
                  {request.name}, {request.partySize} people, {tableRequestDayLabel(request.date)} at {request.time}
                </p>
                {request.note ? <p className="operatorRailBody">{request.note}</p> : null}
                <a className="operatorRailRequestReply"
                  href={request.contactKind === "email" ? `mailto:${request.contactValue}` : `tel:${request.contactValue}`}>
                  {request.contactKind === "email" ? "Reply by email" : "Ring them back"}: {request.contactValue}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export default function OperatorTableRequests({ venueId }: { venueId: string }) {
  const [read, setRead] = useState<Inbox | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    authedActionFetch(
      `/api/table-requests?venueId=${encodeURIComponent(venueId)}`,
      { signal: controller.signal },
      { requiresIdentity: true },
    )
      .then((res) => res.ok ? res.json() : null)
      .then((body: Inbox | null) => {
        if (!controller.signal.aborted) setRead(body && Array.isArray(body.requests) ? body : null);
      })
      .catch(() => {
        if (!controller.signal.aborted) setRead(null);
      });
    return () => controller.abort();
  }, [venueId, attempt]);

  return (
    <section className="operatorRailRequests" aria-label="Venue insights">
      <h3 className="operatorRailRequestsHeading">Your venue this week</h3>
      {read === undefined ? <p className="operatorRailBody" role="status">Checking your requests…</p>
        : read ? <InboxView {...read} />
          : <p className="operatorRailBody" role="status">We could not load your table requests just now.</p>}
      {read !== undefined && (!read || read.status !== "ready" || read.brief?.feedback === null) ? (
        <Button type="button" variant="secondary" onClick={() => {
          setRead(undefined);
          setAttempt((current) => current + 1);
        }}>Try again</Button>
      ) : null}
    </section>
  );
}
