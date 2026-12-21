"use client";

import { useMemo, type MouseEvent } from "react";
import { AlertTriangle, CalendarClock, Info, TrainFront } from "lucide-react";

import PublisherCredit from "@/components/areanews/PublisherCredit";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { useFocusHandoff } from "@/components/ui/useFocusHandoff";
import type { MobileTflStatus, Signal } from "./useMobileTflStatus";

const GROUPS = ["Alerts", "Transport", "Events", "Other"] as const;
const OFFLINE_ERROR = "You look offline. We will retry when you are back.";

function groupFor(signal: Signal): (typeof GROUPS)[number] {
  const kind = signal.kind?.toLowerCase() ?? "";
  if (["alert", "alerts", "safety"].includes(kind)) return "Alerts";
  if (["transport", "transit", "tube", "tfl"].includes(kind)) return "Transport";
  if (["event", "events", "gig", "gigs"].includes(kind)) return "Events";
  return "Other";
}

export default function MobileTflPanel({ status }: { status: MobileTflStatus }) {
  const { targetRef, press } = useFocusHandoff<HTMLDivElement>();
  return (
    <div ref={targetRef} tabIndex={-1} className="mobileTflPanel" role="group" aria-label="TfL updates">
      <TflAnswer status={status} onRetry={(event) => press(event, status.retry)} />
    </div>
  );
}

function TflAnswer({ status, onRetry }: { status: MobileTflStatus; onRetry: (event: MouseEvent<HTMLButtonElement>) => void }) {
  const { payload, failed, linesUnread, checking } = status;

  const disrupted = useMemo(() => payload?.tubeLines?.filter((line) => line.status && line.status.toLowerCase() !== "good service") ?? [], [payload]);
  const grouped = useMemo(() => GROUPS.map((label) => ({ label, rows: (payload?.signals ?? []).filter((signal) => groupFor(signal) === label) })).filter((group) => group.rows.length), [payload]);

  if (failed && !linesUnread) {
    const offline = typeof window !== "undefined" && window.navigator?.onLine === false;
    if (!offline) return <div className="mobileSheetEmpty" role="status"><ReadUnavailable subject="TfL updates" onRetry={onRetry} /></div>;
    return <div className="mobileSheetEmpty" role="status"><Info /><strong>{OFFLINE_ERROR}</strong><p>The map and venue details still work.</p></div>;
  }
  if (!payload) return <div className="mobileSheetSkeleton" role="status">Checking TfL live status</div>;
  if (!disrupted.length && !grouped.length) return <div className="mobileSheetEmpty" role="status"><TrainFront /><strong>Nothing disrupting tonight.</strong><p>Checked live for this session.</p></div>;

  return (
    <div className="mobileTflGroups">
      {linesUnread ? <div role="status">{checking ? "Checking TfL live status" : <ReadUnavailable subject="every TfL line" onRetry={onRetry} />}</div> : null}
      {disrupted.length ? <section><h3><TrainFront size={16} />Transport</h3><ul>{disrupted.map((line) => <li key={`${line.line}-${line.status}`}><strong>{line.line}</strong><span>{line.status}</span>{line.disruption ? <p>{line.disruption}</p> : null}</li>)}</ul></section> : null}
      {grouped.map((group) => <section key={group.label}><h3>{group.label === "Events" ? <CalendarClock size={16} /> : <AlertTriangle size={16} />}{group.label}</h3><ul>{group.rows.map((signal, index) => <li key={`${signal.headline}-${index}`}><strong>{signal.headline}</strong>{signal.detail ? <p>{signal.detail}</p> : null}<span>{[signal.timeWindow, signal.areas?.join(", ")].filter(Boolean).join(" · ")}</span><PublisherCredit className="mobileTflSource" sourceUrl={signal.sourceUrl} /></li>)}</ul></section>)}
    </div>
  );
}
