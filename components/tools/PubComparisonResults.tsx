"use client";

import { useEffect, useRef } from "react";

import { useViewerSession } from "@/components/auth/useViewerSession";
import { trackEvent } from "@/lib/analytics";
import { isMapLensDrinkCategory } from "@/lib/drinks";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { priceContributionMapHref } from "@/lib/priceContributionIntent";
import { venueMapUrl } from "@/lib/venueMapUrl";

import type { PubComparisonResponse, PubComparisonResultVenue } from "@/lib/pubComparison";
import { comparisonMoney, comparisonPubLabel } from "@/lib/pubComparisonPresentation";
import PubComparisonShare from "./PubComparisonShare";

function joinPubLabels(labels: string[]): string {
  if (labels.length < 2) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

function comparisonWalkDifference(start: PubComparisonResultVenue, other: PubComparisonResultVenue): number | null {
  if (start.walk.status !== "routed" || other.walk.status !== "routed"
    || start.walk.method !== other.walk.method || start.walk.timing !== other.walk.timing
    || start.walk.minutes === null || other.walk.minutes === null) return null;
  return other.walk.minutes - start.walk.minutes;
}

function walkingDifferenceCopy(start: PubComparisonResultVenue, difference: number): string {
  const minutes = Math.abs(difference);
  if (difference === 0) return `This walk takes the same time as the walk to ${comparisonPubLabel(start)}.`;
  return `This walk takes ${minutes} ${minutes === 1 ? "minute" : "minutes"} ${difference > 0 ? "longer" : "less"} than the walk to ${comparisonPubLabel(start)}.`;
}

function completePriceCopy(venue: PubComparisonResultVenue, bestTotal: number, bestLabels: string[]): string {
  if (venue.totalPence === bestTotal) return bestLabels.length > 1
    ? "Tied for the lowest complete total."
    : "Lowest complete total.";
  return `${comparisonMoney(venue.totalPence! - bestTotal, venue.id)} more than the lowest complete total ${bestLabels.length > 1
    ? `shared by ${joinPubLabels(bestLabels)}` : `at ${joinPubLabels(bestLabels)}`}.`;
}

function startingPubCopy(start: PubComparisonResultVenue, bestVenues: PubComparisonResultVenue[], bestTotal: number): string {
  if (start.totalPence === null) return "The starting pub has an incomplete order, so there is no saving to compare against it.";
  const saving = start.totalPence - bestTotal;
  if (saving === 0) return bestVenues.length > 1
    ? "Your starting pub ties for the lowest total."
    : "Your starting pub has the lowest total.";
  return `Your round costs ${comparisonMoney(saving, start.id)} less at ${joinPubLabels(bestVenues.map(comparisonPubLabel))} than at your starting pub, ${comparisonPubLabel(start)}.`;
}

function MissingDrink({ venue }: { venue: PubComparisonResultVenue }) {
  if (venue.totalPence !== null || venue.readUnavailable || isNationalBaseVenueId(venue.id)) return null;
  const missing = venue.items.filter((item) => item.status === "missing");
  const drink = missing.length === 1 ? missing[0]?.requested : null;
  if (!drink || !isMapLensDrinkCategory(drink.category)) return null;
  const map = venueMapUrl(venue.id);
  const href = priceContributionMapHref(drink.category === "beer" ? map : `${map}&drink=${drink.category}`, map);
  return (
    <div className="pubComparisonSource">
      <p>Had this here? A photo of the bill can help confirm the drink and size. Crop out personal details.</p>
      <a href={href}>Log what you paid for {drink.drinkLabel}, {drink.serving}</a>
    </div>
  );
}

export default function PubComparisonResults({ result }: { result: PubComparisonResponse }) {
  const first = result.venues[0] ?? null;
  const completeVenues = result.venues.filter((venue) => venue.totalPence !== null);
  const bestTotal = completeVenues.length ? Math.min(...completeVenues.map((venue) => venue.totalPence!)) : null;
  const bestVenues = bestTotal === null ? [] : completeVenues.filter((venue) => venue.totalPence === bestTotal);
  const bestLabels = bestVenues.map(comparisonPubLabel);

  const session = useViewerSession();
  const displayedResult = useRef<{ result: PubComparisonResponse; resolved: boolean } | null>(null);
  useEffect(() => {
    const previous = displayedResult.current;
    if (previous?.result === result && previous.resolved) return;
    displayedResult.current = { result, resolved: session.phase !== "unresolved" };
    if (session.signedOut && result.completeVenueCount >= 2
      && result.venues.filter((venue) => venue.totalPence !== null).length >= 2) {
      trackEvent("pub_comparison_guest_result_viewed");
    }
  }, [result, session.phase, session.signedOut]);

  return <section className="pubComparisonResults" aria-labelledby="comparison-result-title">
    <h2 id="comparison-result-title" tabIndex={-1}>Your order, pub by pub</h2>
    <section className="pubComparisonOutcome" aria-labelledby="comparison-outcome-title">
      <h3 id="comparison-outcome-title">{completeVenues.length > 1 ? "Lowest complete total"
        : completeVenues.length === 1 ? "Complete order total" : "Round total"}</h3>
      {result.venues.some((venue) => venue.items.some((item) => item.substituted))
        ? <p>Some totals use your second choice. Check the drinks at each pub.</p> : null}
      {bestTotal === null ? <p>No pub has prices for your full order. There is no complete total to compare.</p> : <>
        <p className="pubComparisonBestTotal">{comparisonMoney(bestTotal, bestVenues[0]!.id)}</p>
        {bestVenues.length > 1
          ? <p>The lowest total is tied at {comparisonMoney(bestTotal, bestVenues[0]!.id)} between {joinPubLabels(bestLabels)}.</p>
          : <p>At {joinPubLabels(bestLabels)}.</p>}
        {completeVenues.length > 1 && first ? <p className="pubComparisonPriceDifference">
          {startingPubCopy(first, bestVenues, bestTotal)}
        </p> : completeVenues.length === 1
          ? <p>Only one pub has prices for your full order. No saving can be compared between pubs.</p> : null}
      </>}
    </section>
    {result.meetingPoint ? <p>Walks start at {result.meetingPoint.name}. Times use the same walking pace and do not include stops.</p> : null}
    <ol className="pubComparisonResultList">
      {result.venues.map((venue, index) => {
        const walkDifference = first && index > 0 ? comparisonWalkDifference(first, venue) : null;
        const hasKnownPrice = venue.items.some((item) => item.lineTotalPence !== null);
        return <li key={venue.id} className="pubComparisonResult">
          {index === 0 ? <p className="pubComparisonStartingLabel">Starting pub</p> : null}
          <h3>{comparisonPubLabel(venue)}</h3>
          <p className="pubComparisonTotal">{venue.totalPence === null
            ? hasKnownPrice ? `Known subtotal ${comparisonMoney(venue.knownSubtotalPence, venue.id)}. Order incomplete.` : "No complete total for this order. Order incomplete."
            : `Order total ${comparisonMoney(venue.totalPence, venue.id)}`}</p>
          {completeVenues.length > 1 && venue.totalPence !== null
            ? <p className="pubComparisonPriceDifference">{completePriceCopy(venue, bestTotal!, bestLabels)}</p> : null}
          <ul className="pubComparisonEvidence">
            {venue.items.map((item, itemIndex) => <li key={itemIndex}>
              <p>{item.requested.quantity} × {item.substituted ? item.evidence?.drinkLabel : item.requested.drinkLabel}, {item.requested.serving}
                {item.lineTotalPence !== null ? `: ${comparisonMoney(item.lineTotalPence, venue.id)}` : ""}</p>

              {item.substituted ? <p>Second choice. No matching price for {item.requested.drinkLabel} here.</p> : null}
              {item.reason ? <p>{item.reason}</p> : null}
            </li>)}
          </ul>
          <MissingDrink venue={venue} />
          {venue.walk.status === "routed" ? <p>{venue.walk.minutes} {venue.walk.minutes === 1 ? "minute" : "minutes"} on a walking route.</p>
            : venue.walk.status === "unavailable" ? <p>The walking comparison is unavailable for this pub.</p> : null}
          {walkDifference !== null && first ? <p className="pubComparisonWalkDifference">{walkingDifferenceCopy(first, walkDifference)}</p> : null}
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
