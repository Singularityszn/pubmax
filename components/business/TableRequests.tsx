"use client";

import { useState } from "react";

import { AreaChoice, changeFloor } from "@/components/business/TableService";
import type { DueTableRequest, TableInbox } from "@/components/business/useTableInbox";
import { Button } from "@/components/ui/button";
import { authedActionFetch } from "@/lib/authedFetch";
import type { BusinessPub } from "@/lib/businessPubs";
import { londonClockLabel, londonDayKey } from "@/lib/londonHour";
import { discardBody } from "@/lib/responseBody";
import { formatSummonTime } from "@/lib/summonMates";
import { keepsArea, tableHold, type AreaHold } from "@/lib/tableHolds";
import { tableRequestReply, type OperatorTableRequest, type TableRequestOutcome } from "@/lib/tableRequests";
import type { VenueArea } from "@/lib/venueAreas";

/** A night the pub has not answered for leaves the page after a week. */
const ASK_FOR_DAYS = 7;
const DAY_MS = 86_400_000;

const requestDay = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

type Answer = (request: OperatorTableRequest, to: TableRequestOutcome) => Promise<boolean>;
type Keep = (request: OperatorTableRequest, areaId: string | null) => Promise<boolean>;

export type TableAnswers = { holds: readonly AreaHold[]; confirm: (request: OperatorTableRequest, areaId: string) => Promise<boolean>; answer: Answer; keep: Keep; answered: readonly string[] };

/** One set of answers for both lists, so a request answered on this screen stays where it was. */
export function useTableAnswers(pub: BusinessPub, { refresh, change }: TableInbox, holds: readonly AreaHold[]): TableAnswers {
  // A request answered on this screen stays in view, so a wrong tap can be put right.
  const [answered, setAnswered] = useState<readonly string[]>([]);
  const update = (request: OperatorTableRequest, patch: Partial<OperatorTableRequest>) => {
    setAnswered((held) => [...held, request.id]);
    change((held) => ({
      ...held,
      requests: held.requests.map(row => row.id === request.id && row.revision === request.revision
        ? { ...row, ...patch, revision: request.privateOnly ? 0 : (request.revision ?? 0) + 1 } : row),
    }));
  };
  const answer: Answer = async (request, to) => {
    try {
      const response = await authedActionFetch("/api/table-requests", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId: pub.venueId, id: request.id, revision: request.revision, from: request.outcome, to }),
      }, { requiresIdentity: true });
      discardBody(response);
      // On 409 somebody else at the pub answered first. The next read shows what they said.
      if (!response.ok) { refresh(); return false; }
      update(request, { outcome: to, areaId: keepsArea(to) ? request.areaId : null, confirmed: false });
      refresh();
      return true;
    } catch {
      return false;
    }
  };
  const keep: Keep = async (request, areaId) => {
    try {
      const response = await authedActionFetch("/api/business/holds", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId: pub.venueId, id: request.id, revision: request.revision, from: request.areaId ?? null, to: areaId }),
      }, { requiresIdentity: true });
      discardBody(response);
      if (!response.ok) { refresh(); return false; }
      update(request, { areaId, confirmed: Boolean(areaId && request.confirmed) });
      refresh();
      return true;
    } catch {
      return false;
    }
  };
  const confirm = async (request: OperatorTableRequest, areaId: string) => {
    if (request.confirmed || (request.outcome !== null && request.outcome !== "waitlisted" && request.outcome !== "accepted")) return false;
    const ok = await changeFloor(pub.venueId, {
      type: "confirm", id: request.id, areaId, from: request.outcome, revision: request.revision ?? 0,
    }, refresh);
    if (ok) update(request, { outcome: "accepted", areaId, confirmed: true });
    return ok;
  };
  return { answer, keep, answered, confirm, holds };
}

type Listed = { pub: BusinessPub; inbox: TableInbox; answers: TableAnswers; areas: readonly VenueArea[] };

/** Groups whose time has come. Shown while there is one to answer for, or one that still keeps an area. */
export function DidTheyCome({ pub, inbox, answers, areas }: Listed) {
  const oldest = londonDayKey(inbox.at - ASK_FOR_DAYS * DAY_MS);
  const ongoing = (request: DueTableRequest) => {
    if (request.outcome !== "came") return false;
    const stay = tableHold(request.date, request.time, request.fixture !== null, request.reservationUntil);
    return !!stay && stay.until > inbox.at;
  };
  const asking = inbox.requests.filter((request) => request.due && request.date >= oldest
    && (answers.answered.includes(request.id) || request.outcome === null || request.outcome === "waitlisted" || request.outcome === "accepted" || ongoing(request)));
  return asking.length > 0 ? (
    <section className="businessRequests" aria-labelledby="business-came">
      <h2 id="business-came">Did they come?</h2>
      <ul>{asking.map((request) => <RequestRow key={`${request.id}:${request.revision ?? 0}`} pub={pub} request={request} answers={answers} areas={areas} now={inbox.at} />)}</ul>
    </section>
  ) : null;
}

export default function TableRequests({ pub, inbox, answers, areas, heading }: Listed & {
  /** The day book sends the person here. */
  heading: React.Ref<HTMLHeadingElement>;
}) {
  const { data, failed, refresh, requests } = inbox;
  const ready = data?.status === "ready";
  const coming = requests.filter((request) => !request.due);
  return (
    <section className="businessRequests" aria-labelledby="business-requests">
      <h2 id="business-requests" ref={heading} tabIndex={-1}>Table requests</h2>
      {coming.length > 0 ? (
        <ul>{coming.map((request) => <RequestRow key={`${request.id}:${request.revision ?? 0}`} pub={pub} request={request} answers={answers} areas={areas} now={inbox.at} />)}</ul>
      ) : ready ? (
        <p>
          {data.floor?.open ? "None waiting. New requests show here and come to your email." : "No upcoming requests."}
        </p>
      )
        : !failed && !data ? <p role="status">Loading your table requests…</p> : null}
      {failed || (data && !ready) ? (
        <div className="businessRetry" role="status">
          <p>We could not check for new table requests just now.</p>
          <Button shape="pill" type="button" variant="secondary" onClick={refresh}>Try again</Button>
        </div>
      ) : null}
    </section>
  );
}

type Choice = readonly [to: TableRequestOutcome, label: string];
const PRIVATE: readonly Choice[] = [["accepted", "Accept"], ["declined", "Decline"]];
const REPLY: readonly Choice[] = [["waitlisted", "Waitlist"], ["declined", "Decline"]];
const CAME: readonly Choice[] = [["came", "They came"], ["missed", "They didn’t"]];
const SAID: Record<TableRequestOutcome, string> = {
  accepted: "Table confirmed",
  waitlisted: "On the waiting list",
  cancelled: "Cancelled",
  declined: "You said no",
  came: "They came",
  missed: "They didn’t come",
};

function answerChoices(request: DueTableRequest, awaitingReply: boolean, active: boolean): readonly Choice[] {
  if (!request.due || request.outcome === "declined") return request.privateOnly ? PRIVATE : REPLY;
  if (!awaitingReply || request.privateOnly) return CAME;
  return [...CAME, ...REPLY.filter(([to]) => active || to === "declined")];
}

function RequestRow({ pub, request, answers, areas, now }: {
  pub: BusinessPub;
  request: DueTableRequest;
  answers: TableAnswers;
  areas: readonly VenueArea[];
  now: number;
}) {
  const [changing, setChanging] = useState(false);
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const { due, outcome } = request;
  const stay = tableHold(request.date, request.time, request.fixture !== null, request.reservationUntil);
  const note = outcome === "accepted" && !request.confirmed && !request.privateOnly;
  const settled = outcome !== null && outcome !== "waitlisted" && !note && !(due && outcome === "accepted");
  const awaitingReply = note || outcome === null || outcome === "waitlisted";
  const active = stay && stay.until > now;
  const choices = answerChoices(request, awaitingReply, Boolean(active));
  const choose = async (to: TableRequestOutcome) => {
    setState("saving");
    const saved = await answers.answer(request, to);
    setState(saved ? "idle" : "failed");
    if (saved) setChanging(false);
  };
  const confirm = async (areaId: string) => {
    setState("saving");
    setState(await answers.confirm(request, areaId) ? "idle" : "failed");
  };
  return (
    <li>
      <p className="businessWhen">
        <strong>{requestDay.format(new Date(request.date))}</strong> <span>{formatSummonTime(request.time)}</span>
      </p>
      <div>
        <p className="businessWho">{request.name}, {request.partySize} people</p>
        {request.note ? <p>{request.note}</p> : null}
        {request.fixture ? <p>{request.fixture}</p> : null}
      </div>
      <div className="businessAnswer">
        {settled && !changing ? (
          <>
            <p role="status">{request.privateOnly && outcome === "accepted" ? "You said yes" : SAID[outcome]}</p>
            {outcome === "accepted" || outcome === "declined" ? <Contact pub={pub} request={request} outcome={outcome} /> : null}
            {(outcome === "accepted" && !request.privateOnly) || outcome === "cancelled" ? null : <button type="button" className="businessLink" aria-label={`Change your answer: ${request.name}`} onClick={() => setChanging(true)}>Change</button>}
          </>
        ) : (
          <>
            {outcome === "waitlisted" && <p role="status">On the waiting list</p>}
            {note && <p role="status">Private note. The guest has no confirmation here.</p>}
            {!request.privateOnly && active && awaitingReply &&
              <AreaChoice areas={areas} holds={answers.holds.filter(hold => hold.requestId !== request.id)} from={Math.max(now, stay.from)} until={stay.until} size={request.partySize} busy={state === "saving"} label="Confirm a table"
                onSelect={areaId => void confirm(areaId)} />}
            {choices.filter(([to]) => to !== outcome).map(([to, label]) => (
              <Button shape="pill" key={to} type="button" variant="secondary" aria-label={`${label}: ${request.name}`} disabled={state === "saving"} onClick={() => void choose(to)}>
                {label}
              </Button>
            ))}
            {due ? null : <Contact pub={pub} request={request} outcome={null} />}
          </>
        )}
        {outcome === "accepted" && request.confirmed && <button type="button" className="businessLink" disabled={state === "saving"}
          onClick={() => void choose("cancelled")}>Cancel table</button>}
        {state === "failed" ? <p role="alert">That did not save. Check the request and available seats.</p> : null}
        {changing ? null : <KeepArea request={request} areas={areas} now={now} onKeep={answers.keep} />}
      </div>
    </li>
  );
}

/** The area the pub keeps for a group it expects: one of its own, or none. Gone once the stay is over. */
function KeepArea({ request, areas, now, onKeep }: { request: DueTableRequest; areas: readonly VenueArea[]; now: number; onKeep: Keep }) {
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const stay = tableHold(request.date, request.time, request.fixture !== null, request.reservationUntil);
  // No `areaId` at all means the pub cannot keep an area yet.
  if (request.areaId === undefined || areas.length === 0 || !keepsArea(request.outcome) || !stay || stay.until <= now) return null;
  const privateArea = !request.confirmed && request.reservationUntil === undefined;
  const choose = async (areaId: string | null) => {
    setState("saving");
    setState(await onKeep(request, areaId) ? "idle" : "failed");
  };
  return (
    <>
      <label className="businessField">
        {request.outcome === "accepted" && !request.confirmed ? "Private area" : "Area"}
        <select aria-label={`Area: ${request.name}`} value={request.areaId ?? ""} disabled={state === "saving"} onChange={(event) => void choose(event.target.value || null)}>
          <option value="" disabled={request.confirmed === true}>
            {request.areaId && !request.confirmed ? "Free the seats" : "Choose an area"}
          </option>
          {areas.filter(area => area.id === request.areaId || (area.state === "free" && ((privateArea && area.seats === null) || (area.seats ?? 0) >= request.partySize)))
            .map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}
        </select>
      </label>
      {request.areaId ? <p>Held until {formatSummonTime(londonClockLabel(stay.until))}</p> : null}
      {state === "failed" ? <p role="alert">That did not save. Check the request and available seats.</p> : null}
    </>
  );
}

/** One way to reach the guest. After an answer the email already says it. */
function Contact({ pub, request, outcome }: {
  pub: BusinessPub;
  request: OperatorTableRequest;
  outcome: "accepted" | "declined" | null;
}) {
  if (request.contactKind === "phone") {
    return <Reach told={outcome !== null} href={`tel:${request.contactValue}`}>Ring {request.name}</Reach>;
  }
  const reply = outcome ? tableRequestReply(pub.name, request, outcome) : null;
  const query = reply ? `?subject=${encodeURIComponent(reply.subject)}&body=${encodeURIComponent(reply.body)}` : "";
  return <Reach told={outcome !== null} href={`mailto:${request.contactValue}${query}`}>Email {request.name}</Reach>;
}

function Reach({ told, href, children }: { told: boolean; href: string; children: React.ReactNode }) {
  return told ? <Button shape="pill" asChild variant="secondary"><a href={href}>{children}</a></Button>
    : <a className="businessLink" href={href}>{children}</a>;
}
