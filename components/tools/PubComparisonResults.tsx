"use client";

import { useEffect, useRef } from "react";

import { useViewerSession } from "@/components/auth/useViewerSession";
import { trackEvent } from "@/lib/analytics";
import type { PubComparisonResponse } from "@/lib/pubComparison";
import { comparisonDetour, comparisonMoney, comparisonPubLabel } from "@/lib/pubComparisonPresentation";
import PubComparisonShare from "./PubComparisonShare";

export default function PubComparisonResults({ result }: { result: PubComparisonResponse }) {
  const session = useViewerSession();
  const displayedResult = useRef<{ result: PubComparisonResponse; phase: "unresolved" | "signed-in" | "signed-out" } | null>(null);
  const hasTwoCompleteTotals = result.completeVenueCount >= 2
    && result.venues.filter((venue) => venue.totalPence !== null).length >= 2;
  const first = result.venues[0];

  useEffect(() => {
    const previous = displayedResult.current;
    if (previous?.result !== result) {
      displayedResult.current = { result, phase: session.phase };
      if (session.signedOut && hasTwoCompleteTotals) trackEvent("pub_comparison_guest_result_viewed");
      return;
    }
    if (previous.phase !== "unresolved") return;
    if (session.signedIn) {
      previous.phase = "signed-in";
      return;
    }
    if (session.signedOut) {
      previous.phase = "signed-out";
      if (hasTwoCompleteTotals) trackEvent("pub_comparison_guest_result_viewed");
    }
  }, [hasTwoCompleteTotals, result, session.phase, session.signedIn, session.signedOut]);

  return <section className="pubComparisonResults" aria-labelledby="comparison-result-title">
    <h2 id="comparison-result-title" tabIndex={-1}>Your order, pub by pub</h2>
    {result.completeVenueCount < 2 ? <p>No saving is shown until two pubs have prices for your whole order.</p> : null}
    {result.meetingPoint ? <p>Walks start at {result.meetingPoint.name}. Times use the same walking pace and do not include stops.</p> : null}
    <ol className="pubComparisonResultList">
      {result.venues.map((venue, index) => {
        const detour = first && index > 0 ? comparisonDetour(first, venue) : null;
        return <li key={venue.id} className="pubComparisonResult">
          <h3>{comparisonPubLabel(venue)}</h3>
          <p className="pubComparisonTotal">{venue.totalPence === null
            ? `Known subtotal ${comparisonMoney(venue.knownSubtotalPence)}. Order incomplete.`
            : `Order total ${comparisonMoney(venue.totalPence)}`}</p>
          <ul className="pubComparisonEvidence">
            {venue.items.map((item, itemIndex) => <li key={itemIndex}>
              <p>{item.requested.quantity} × {item.requested.drinkLabel}, {item.requested.serving}
                {item.lineTotalPence !== null ? `: ${comparisonMoney(item.lineTotalPence)}` : ""}</p>

              {item.reason ? <p>{item.reason}</p> : null}
            </li>)}
          </ul>
          {venue.walk.status === "routed" ? <p>{venue.walk.minutes} minutes on a walking route.</p>
            : venue.walk.status === "unavailable" ? <p>The walking comparison is unavailable for this pub.</p> : null}
          {detour && first ? <p>Compared with {comparisonPubLabel(first)}: {detour.savingPence === 0 ? "the same total"
            : `${comparisonMoney(Math.abs(detour.savingPence))} ${detour.savingPence > 0 ? "less" : "more"}`}, and {detour.extraMinutes === 0 ? "the same walk time"
              : `${Math.abs(detour.extraMinutes)} minutes ${detour.extraMinutes > 0 ? "more" : "less"} walking`}.</p> : null}
          <div className="pubComparisonActions">
            <a href={venue.mapHref} aria-label={`Open this pub to plan: ${comparisonPubLabel(venue)}`} onClick={() => trackEvent("pub_comparison_map_requested")}>Open this pub to plan</a>
            <a href={`/pubs/${encodeURIComponent(venue.id)}#ledger`} aria-label={`Read the pub record: ${comparisonPubLabel(venue)}`}>Read the pub record</a>
          </div>
          <p>On the map, keep this pub for your plan. Your comparison order stays here. The planner uses its own drink choices and invitation.</p>
        </li>;
      })}
    </ol>
    <PubComparisonShare venues={result.venues} />
  </section>;
}
