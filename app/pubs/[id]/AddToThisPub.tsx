"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { useLedgerLive } from "@/components/ledger/LedgerLive";

import BarTabSection from "./BarTabSection";
import LinkedDetails from "./LinkedDetails";

/** One invitation to add to the page. The Bar Tab leaves it once the pub has a pint to show. */
export default function AddToThisPub({ venueId, venueName, children }: { venueId: string; venueName: string; children: ReactNode }) {
  const { state } = useLedgerLive();
  const barTab = <BarTabSection venueId={venueId} venueName={venueName} />;
  const hasPints = state.status === "ready" && (state.log.barTab?.tileCount ?? 0) > 0;
  const landed = useRef(false);
  // A #tab link landed in the group. The Bar Tab has just left it, so the link has to land again.
  useEffect(() => {
    if (!hasPints || landed.current) return;
    landed.current = true;
    if (window.location.hash === "#tab") document.getElementById("tab")?.scrollIntoView();
  }, [hasPints]);
  return (
    <>
      {hasPints ? barTab : null}
      <LinkedDetails className="pubPage__section pubPage__group" summary="Been here? Add to this page">
        {hasPints ? null : barTab}
        {children}
      </LinkedDetails>
    </>
  );
}
