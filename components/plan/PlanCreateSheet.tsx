import Link from "next/link";
import { Check, X } from "lucide-react";
import type { ReactNode } from "react";

import PlanQuickAskBar from "@/components/plan/PlanQuickAskBar";
import "./planCreateSheet.css";
import PlanCoverSlot from "@/components/plan/PlanCoverSlot";
import type { PendingPlanCover } from "@/components/plan/planCoverPreset";
import { PLAN_EARLY_RECOVERY_PROBE, PLAN_EARLY_SUGGEST_ID } from "@/components/plan/planEarlyChoice";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/buttonVariants";
import { IconButton } from "@/components/ui/icon-button";
import { PLAN_HEADING } from "@/lib/planCopy";

/**
 * The one create sheet (issue #3913): the way out, the name of the screen and
 * the save in its bar, then the prototype's order: what the crawl is called
 * and when, then the pubs, then the one action.
 */
export default function PlanCreateSheet({ saveDisabled, saveLabel, notice, details, children, foot, askDisabled, onAsk, onPendingCover }: {
  askDisabled: boolean;
  onAsk: (query: string) => void;
  onPendingCover: (cover: PendingPlanCover | null) => void;
  saveDisabled: boolean;
  saveLabel: string;
  notice: ReactNode;
  /** The name and the time. */
  details: ReactNode;
  /** The pub picker and the stops. */
  children: ReactNode;
  foot: ReactNode;
}) {
  return (
    <div className="planOwnCrawl__entry">
      <header className="planOwnCrawl__heading">
        <IconButton asChild aria-label="Close and go to Vibes"><Link href="/tonight" prefetch={false}><X size={20} aria-hidden="true" /></Link></IconButton>
        <h1>{PLAN_HEADING}</h1>
        <IconButton type="submit" variant="primary" aria-label="Save crawl now" disabled={saveDisabled}><Check size={20} aria-hidden="true" /></IconButton>
      </header>
      {notice}
      <div className="planCreateSheet__columns">
        <div className="planCreateSheet__left">
          <PlanCoverSlot onPendingCover={onPendingCover} />
        </div>
        <div className="planCreateSheet__right">
          <section className="planOwnCrawl__details" aria-label="Crawl details">{details}</section>
          {children}
          <PlanQuickAskBar disabled={askDisabled} onAsk={onAsk} />
          {foot}
          <div className="planComposer__lock">
            <Button type="submit" shape="pill" disabled={saveDisabled}>{saveLabel}</Button>
          </div>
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
      <summary>More</summary>
      {ask ? <>
        <button type="button" className={buttonVariants({ variant: "secondary", shape: "pill" })} suppressHydrationWarning popoverTarget={live ? undefined : PLAN_EARLY_SUGGEST_ID} popoverTargetAction="show" onClick={(event) => { event.currentTarget.closest("details")?.removeAttribute("open"); ask(); }}>Suggest pubs</button>
        {live ? null : <script dangerouslySetInnerHTML={{ __html: PLAN_EARLY_RECOVERY_PROBE }} />}
      </> : null}
      {children}
    </details>
  );
}
