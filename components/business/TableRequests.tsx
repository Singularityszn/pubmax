"use client";

import { useEffect, useState } from "react";

import { useBusinessRead } from "@/components/business/useBusinessRead";
import { Button } from "@/components/ui/button";
import { authedActionFetch } from "@/lib/authedFetch";
import type { BusinessPub } from "@/lib/businessPubs";
import { londonDayKey } from "@/lib/londonHour";
import { discardBody } from "@/lib/responseBody";
import { formatSummonTime } from "@/lib/summonMates";
import { TABLE_REQUESTS_LIVE, tableRequestReply, type OperatorTableRequest, type TableRequestOutcome } from "@/lib/tableRequests";

const REFRESH_MS = 20_000;
/** A night the pub has not answered for leaves the page after a week. */
const ASK_FOR_DAYS = 7;
const DAY_MS = 86_400_000;

const londonClock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Europe/London" });

const requestDay = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

type Inbox = { status: "ready" | "degraded"; requests: OperatorTableRequest[] };
type Answer = (request: OperatorTableRequest, to: TableRequestOutcome) => Promise<boolean>;

export default function TableRequests({ pub }: { pub: BusinessPub }) {
  const { data, at, failed, refresh, change } = useBusinessRead<Inbox>(
    `/api/table-requests?venueId=${encodeURIComponent(pub.venueId)}`, REFRESH_MS, true);
  // A request answered on this screen stays in view, so a wrong tap can be put right.
  const [answered, setAnswered] = useState<readonly string[]>([]);
  const now = `${londonDayKey(at)} ${londonClock.format(at)}`;
  const oldest = londonDayKey(at - ASK_FOR_DAYS * DAY_MS);
  const ready = data?.status === "ready";
  const requests = (data?.requests ?? [])
    .map((request) => ({ ...request, due: `${request.date} ${request.time}` <= now }))
    .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  const asking = requests.filter((request) => request.due && request.date >= oldest
    && (answered.includes(request.id) || request.outcome === null || request.outcome === "accepted"));
  const coming = requests.filter((request) => !request.due);
  const waiting = coming.filter((request) => request.outcome === null).length;
  // The tab shows this count, and the desktop app reads it to give an alert (desktop/src/main.rs).
  useEffect(() => {
    const plain = document.title;
    if (waiting > 0) document.title = `(${waiting}) ${plain}`;
    return () => { document.title = plain; };
  }, [waiting]);

  const answer: Answer = async (request, to) => {
    try {
      const response = await authedActionFetch("/api/table-requests", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ venueId: pub.venueId, id: request.id, from: request.outcome, to }),
      }, { requiresIdentity: true });
      discardBody(response);
      // On 409 somebody else at the pub answered first. The next read shows what they said.
      if (!response.ok && response.status !== 409) return false;
      setAnswered((held) => [...held, request.id]);
      if (response.ok) {
        change((inbox) => ({ ...inbox, requests: inbox.requests.map((row) => (row.id === request.id ? { ...row, outcome: to } : row)) }));
      }
      refresh();
      return true;
    } catch {
      return false;
    }
  };

  return (
    <div className="businessRequests">
      {asking.length > 0 ? (
        <section aria-labelledby="business-came">
          <h2 id="business-came">Did they come?</h2>
          <ul>{asking.map((request) => <RequestRow key={request.id} pub={pub} request={request} onAnswer={answer} />)}</ul>
        </section>
      ) : null}
      <section aria-labelledby="business-requests">
        <h2 id="business-requests">Table requests</h2>
        {coming.length > 0 ? (
          <ul>{coming.map((request) => <RequestRow key={request.id} pub={pub} request={request} onAnswer={answer} />)}</ul>
        ) : ready ? (
          <p>
            {TABLE_REQUESTS_LIVE
              ? "None waiting. New ones show here and come to your email."
              : "Coming soon. They’ll show here and come to your email."}
          </p>
        )
          : !failed && !data ? <p role="status">Loading your table requests…</p> : null}
        {failed || (data && !ready) ? (
          <div className="businessRetry" role="status">
            <p>We could not check for new table requests just now.</p>
            <Button shape="pill" type="button" variant="secondary" size="sm" onClick={refresh}>Try again</Button>
          </div>
        ) : null}
      </section>
    </div>
  );
}

type Choice = readonly [to: TableRequestOutcome, label: string];
const REPLY: readonly Choice[] = [["accepted", "Accept"], ["declined", "Decline"]];
const CAME: readonly Choice[] = [["came", "They came"], ["missed", "They didn’t"]];
const SAID: Record<TableRequestOutcome, string> = {
  accepted: "You said yes",
  declined: "You said no",
  came: "They came",
  missed: "They didn’t come",
};

function RequestRow({ pub, request, onAnswer }: {
  pub: BusinessPub;
  request: OperatorTableRequest & { due: boolean };
  onAnswer: Answer;
}) {
  const [changing, setChanging] = useState(false);
  const [state, setState] = useState<"idle" | "saving" | "failed">("idle");
  const { due, outcome } = request;
  const settled = outcome !== null && !(due && outcome === "accepted");
  const choose = async (to: TableRequestOutcome) => {
    setState("saving");
    const saved = await onAnswer(request, to);
    setState(saved ? "idle" : "failed");
    if (saved) setChanging(false);
  };
  return (
    <li>
      <p className="businessWhen">
        <strong>{requestDay.format(new Date(request.date))}</strong> <span>{formatSummonTime(request.time)}</span>
      </p>
      <div>
        <p className="businessWho">{request.name}, {request.partySize} people</p>
        {request.note ? <p>{request.note}</p> : null}
      </div>
      <div className="businessAnswer">
        {settled && !changing ? (
          <>
            <p role="status">{SAID[outcome]}</p>
            {outcome === "accepted" || outcome === "declined" ? <Contact pub={pub} request={request} outcome={outcome} /> : null}
            <button type="button" className="businessLink" aria-label={`Change your answer: ${request.name}`} onClick={() => setChanging(true)}>Change</button>
          </>
        ) : (
          <>
            {(due && outcome !== "declined" ? CAME : REPLY).map(([to, label]) => (
              <Button shape="pill" key={to} type="button" variant="secondary" aria-label={`${label}: ${request.name}`} disabled={state === "saving"} onClick={() => void choose(to)}>
                {label}
              </Button>
            ))}
            {due ? null : <Contact pub={pub} request={request} outcome={null} />}
          </>
        )}
        {state === "failed" ? <p role="alert">That did not save. Try again.</p> : null}
      </div>
    </li>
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
