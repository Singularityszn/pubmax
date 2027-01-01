"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronDown, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, type ReactNode } from "react";

import "./planCreateSheet.css";
import { PLAN_EARLY_RECOVERY_PROBE, PLAN_EARLY_SUGGEST_ID } from "@/components/plan/planEarlyChoice";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/buttonVariants";
import { IconButton } from "@/components/ui/icon-button";
import { PLAN_CREATE_NEEDS_PUB_LABEL, PLAN_CREATE_SAVING_LABEL, PLAN_CREATE_SAVE_LABEL, PLAN_HEADING } from "@/lib/planCopy";
import { usePhoneLayout } from "@/lib/usePhoneLayout";
import type { EventSchedule } from "@/lib/planEventSchedule";
import { formatPlanStartLabel } from "@/lib/planPresentation";

/**
 * Pick your own pubs: what the plan is called and when, then the pubs, then
 * the one action.
 */
export default function PlanCreateSheet({ saveDisabled, needsPub, saveNote, isSaving, notice, details, children, foot, perHead, meetName, event, exitMystery }: {
  /** Only while nothing can be pressed: before hydration, or while a request runs. */
  saveDisabled: boolean;
  needsPub: boolean;
  /** What stops the save, beside the button so a pinned bar shows it. */
  saveNote: ReactNode;
  isSaving: boolean;
  notice: ReactNode;
  /** The name and the time. */
  details: ReactNode;
  /** The pub picker and the stops. */
  children: ReactNode;
  foot: ReactNode;
  perHead: { amount: string; isPint: boolean } | null;
  meetName: string | null;
  exitMystery?: () => void;
  event?: { schedule?: EventSchedule; area: string | null; venue?: string };
}) {
  const router = useRouter();
  const phone = usePhoneLayout();
  const essentials = useRef<HTMLDivElement>(null);
  const searchArrival = useRef<MutationObserver | null>(null);
  useEffect(() => () => searchArrival.current?.disconnect(), []);
  const cost = perHead ? (
    <div className="planCreateSheet__cost">
      <p>{perHead.amount} a head</p>
      <p>{perHead.isPint ? "One pint at each stop." : "One drink at each stop."}</p>
    </div>
  ) : null;
  function goBack() {
    if (window.history.length > 1) {
      router.back();
      return;
    }
    router.push("/map");
  }

  function focusPubSearch(): boolean {
    const search = essentials.current?.querySelector<HTMLInputElement>('input[type="search"]');
    search?.focus({ preventScroll: true });
    search?.scrollIntoView({ block: "center" });
    return Boolean(search);
  }

  function findPub() {
    searchArrival.current?.disconnect();
    if (focusPubSearch() || !essentials.current) return;
    // The pub search loads after the sheet, so an early press waits for it,
    // unless the person has moved to another field by then.
    const pressedFrom = document.activeElement;
    const arrival = new MutationObserver(() => {
      const moved = document.activeElement !== pressedFrom && document.activeElement !== document.body;
      if (moved || focusPubSearch()) arrival.disconnect();
    });
    searchArrival.current = arrival;
    arrival.observe(essentials.current, { childList: true, subtree: true });
  }

  return (
    <div className="planOwnCrawl__entry">
      <header className="planOwnCrawl__heading">
        <IconButton type="button" aria-label="Close and go back" onClick={goBack}><X size={20} aria-hidden="true" /></IconButton>
        <h1>{PLAN_HEADING}</h1>
        <span aria-hidden="true" />
      </header>
      {notice}
      <div className="planCreateSheet__columns">
        <div ref={essentials} className="planCreateSheet__right">
          <section className="planOwnCrawl__details" aria-label="Crawl details">{details}</section>
          {exitMystery && <div className="planCreateSheet__event">
            Friends see the first stop and can reveal the rest.
            <Button type="button" variant="ghost" disabled={saveDisabled} onClick={exitMystery}>Exit mystery</Button>
          </div>}
          {meetName ? <p className="planCreateSheet__meet"><strong>Meet ·</strong> {meetName}</p> : null}
          {event && <p className="planCreateSheet__event" role="status">{event.schedule
            ? <><strong>Event ·</strong> {[formatPlanStartLabel(new Date(event.schedule.start).toISOString()), event.venue, event.area].filter(Boolean).join(" · ")}</>
            : "The time or stops changed. The event times no longer apply."}</p>}
          {children}
          {!phone && cost}
          {foot}
        </div>
        <div className="planCreateSheet__save planComposer__lock">
          {phone && cost}
          {saveNote}
          <Button type={needsPub ? "button" : "submit"} variant={needsPub ? "secondary" : "primary"} shape="pill" disabled={saveDisabled} onClick={needsPub ? findPub : undefined}>
            {isSaving ? PLAN_CREATE_SAVING_LABEL : needsPub ? PLAN_CREATE_NEEDS_PUB_LABEL : exitMystery ? "Save mystery night" : PLAN_CREATE_SAVE_LABEL}
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * The rarely used doors share one disclosure at the foot of the sheet. It sits
 * outside the form because the import dialog holds a form of its own.
 */
export function PlanMoreDoor({ ask, live, children }: {
  /** Opens the ask box. Absent once the crawl has a pub. */
  ask?: () => void;
  /** False until the composer hydrates: the ask then opens natively (planEarlyChoice.ts). */
  live: boolean;
  children: ReactNode;
}) {
  return (
    <details className="planMore">
      <summary>More options<ChevronDown size={ICON_SIZE.inline} aria-hidden="true" /></summary>
      {ask ? <>
        <button type="button" className={buttonVariants({ variant: "secondary", shape: "pill" })} suppressHydrationWarning popoverTarget={live ? undefined : PLAN_EARLY_SUGGEST_ID} popoverTargetAction="show" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); ask(); }}>Describe your night</button>
        {live ? null : <script dangerouslySetInnerHTML={{ __html: PLAN_EARLY_RECOVERY_PROBE }} />}
      </> : null}
      {children}
    </details>
  );
}
