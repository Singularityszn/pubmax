"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, Undo2 } from "lucide-react";

import IntentLink from "@/components/nav/IntentLink";
import PalSignInNeeded from "@/components/pal/PalSignInNeeded";
import { PintPriceBadge } from "@/components/PriceBadge";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import type { AskDraftProposal, AskDraftStop } from "@/lib/ask/types";
import { BEERS } from "@/lib/beers";
import { DEFAULT_CITY_ID } from "@/lib/cities";
import { tryGetNightArea } from "@/lib/nightAreas";
import { writeAskPlanDraft } from "@/lib/conciergeAskClient";
import { formatGbp } from "@/lib/formatGbp";
import type { PalCard } from "@/lib/palChat";
import { palDraftStops, palDraftSummary, undoPalDraft } from "@/lib/palDraft";
import { requestPalDraftSwap, type PalDraftConversation } from "@/lib/palDraftSwap";
import { resolvePalVenueOpenTarget } from "@/lib/palOpenVenue";
import { planPalRouteHandoffHref } from "@/lib/planOccasion";
import { TABLE_REQUEST_ACTION_LABEL } from "@/lib/tableRequests";
import { venueTableRequestUrl } from "@/lib/venueMapUrl";

import "./palDraft.css";

type Notice = { tone: "status" | "alert"; message: string; needsSignIn?: boolean };

function SummaryLine({ draft, stops }: { draft: AskDraftProposal; stops: readonly AskDraftStop[] }) {
  const { pintsGbp, unpriced, walkMinutes, overLimit } = palDraftSummary(stops, draft.pintLimitGbp);
  if (draft.showPints === false) return (
    <div className="palDraftSummary">
      {walkMinutes !== null ? <p>{walkMinutes} min walking in total</p> : null}
      <p>We can’t check those prices on this route.</p>
    </div>
  );
  const beer = BEERS.find(({ id }) => id === draft.beerId);
  const area = beer ? tryGetNightArea(draft.planArea) : null;
  const limit = draft.pintLimitGbp === undefined ? "" : ` up to ${formatGbp(draft.pintLimitGbp)}`;
  const comparison = beer ? `${beer.label}${area ? ` in ${area.name}` : ""}${limit}` : null;
  const routeBudgetPence = draft.routeBudgetPence ?? null;
  const overBudget = routeBudgetPence !== null && pintsGbp !== null && Math.round(pintsGbp * 100) > routeBudgetPence;
  return (
    <div className="palDraftSummary">
      {pintsGbp !== null || walkMinutes !== null ? (
        <p>
          {pintsGbp !== null ? <span><b>{formatGbp(pintsGbp)}</b> for one {beer?.label ?? "pint"} at each stop</span> : null}
          {walkMinutes !== null ? <span><b>{walkMinutes} min</b> walking in total</span> : null}
        </p>
      ) : null}
      {routeBudgetPence !== null ? (
        <p>{overBudget ? "This draft is over your" : "Plan will check your"} {formatGbp(routeBudgetPence / 100)} budget for the whole route.</p>
      ) : null}
      {unpriced > 0 ? <p>{unpriced === 1 ? "1 stop has" : `${unpriced} stops have`} no price yet.</p> : null}
      {draft.pintLimitGbp !== undefined && overLimit > 0 ? (
        <p>{overLimit === 1 ? "1 stop is" : `${overLimit} stops are`} over your {formatGbp(draft.pintLimitGbp)} a pint.</p>
      ) : null}
      {comparison ? (
        <Link<string> prefetch={false} className="palDraftTable" href={`/map?q=${encodeURIComponent(comparison)}`}>
          Compare {comparison}{!area && !limit ? " on the map" : ""}
        </Link>
      ) : null}
    </div>
  );
}

/**
 * The Pub Pal's draft crawl: its stops in order, a swap for any one of them,
 * and the hand-over to Plan. Nothing is saved here. Plan always gets the stops
 * on screen, and a swap that fails or finds nothing leaves them alone.
 */
export default function PalDraft({
  draft, cards, conversation, owner, knownVenueIds, tablePartySize, tableVenueIds, onRevise, onDismiss,
}: {
  draft: AskDraftProposal;
  cards: readonly PalCard[];
  /** Read at the tap, so a question asked after the draft counts. */
  conversation: () => PalDraftConversation;
  owner: string;
  knownVenueIds: ReadonlySet<string> | null;
  tablePartySize: number | null;
  tableVenueIds: ReadonlySet<string> | null;
  onRevise: (next: AskDraftProposal) => void;
  onDismiss: () => void;
}) {
  const [swapping, setSwapping] = useState<number | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const openRef = useRef<HTMLAnchorElement | null>(null);
  useEffect(() => () => requestRef.current?.abort(), []);

  const stops = palDraftStops(draft, cards);
  const canUndo = Boolean(draft.history?.length);

  const swap = async (stopIndex: number) => {
    if (requestRef.current) return;
    const controller = new AbortController();
    requestRef.current = controller;
    setSwapping(stopIndex);
    setNotice(null);
    const result = await requestPalDraftSwap({ ...draft, stops }, stopIndex, DEFAULT_CITY_ID, conversation(), controller.signal);
    if (result === null) return;
    requestRef.current = null;
    setSwapping(null);
    if (result.status === "swapped") onRevise(result.draft);
    setNotice(result.status === "failed"
      ? { tone: "alert", message: result.message, needsSignIn: result.needsSignIn }
      : { tone: "status", message: result.message });
  };

  const undo = () => {
    const previous = undoPalDraft(draft);
    if (!previous || requestRef.current) return;
    onRevise(previous);
    setNotice({ tone: "status", message: "Your last draft is back." });
    // Undo leaves with the last earlier draft, so focus moves on to the next action.
    if (!previous.history?.length) openRef.current?.focus();
  };

  return (
    <section className="palDraft" aria-label="Your draft">
      <ol className="palDraftStops">
        {stops.map((stop, index) => (
          // Keyed by place in the walk, so a swap keeps focus on its own button.
          <li key={index} className="palDraftStop" aria-busy={swapping === index || undefined}>
            <span className="palDraftNumber" aria-hidden="true">{index + 1}</span>
            <div className="palDraftFacts">
              <Link<string>
                prefetch={false}
                className="palDraftName"
                href={resolvePalVenueOpenTarget(stop.venueId, knownVenueIds).href}
              >
                {stop.name}
              </Link>
              {draft.showPints !== false && <p className="palDraftPint">
                {stop.priceGbp !== null ? <PintPriceBadge priceGbp={stop.priceGbp} venueId={stop.venueId} /> : <span>No price yet</span>}
                {stop.drink ? <span>{stop.drink}</span> : null}
              </p>}
              {stop.walkMinutes !== null ? <p>{stop.walkMinutes} min walk from stop {index}</p> : null}
              {stop.note && stop.note !== stop.drink ? <p>{stop.note}</p> : null}
              {tablePartySize !== null && tableVenueIds?.has(stop.venueId) ? (
                <Link<string>
                  prefetch={false}
                  className="palDraftTable"
                  href={venueTableRequestUrl(stop.venueId, tablePartySize)}
                  aria-label={`${TABLE_REQUEST_ACTION_LABEL} at ${stop.name}`}
                >
                  {TABLE_REQUEST_ACTION_LABEL}
                </Link>
              ) : null}
            </div>
            <Button
              type="button"
              variant="ghost"
              aria-label={`Swap stop ${index + 1}, ${stop.name}`}
              aria-disabled={swapping !== null || undefined}
              onClick={() => void swap(index)}
            >
              <ArrowLeftRight size={16} aria-hidden="true" />
              {swapping === index ? "Looking" : "Swap"}
            </Button>
          </li>
        ))}
      </ol>
      <SummaryLine draft={draft} stops={stops} />
      {notice?.needsSignIn ? <PalSignInNeeded message={notice.message} retryQuery={draft.query} /> : (
        <p className="palDraftNotice" role={notice?.tone ?? "status"}>{notice?.message}</p>
      )}
      <div className="palDraftActions">
        <IntentLink
          ref={openRef}
          className="palChatPlanHandoff pressable"
          href={planPalRouteHandoffHref(draft.query)}
          onClick={(event) => {
            trackEvent("concierge_result_tap");
            const saved = writeAskPlanDraft({
              query: draft.query,
              stopIds: draft.stopIds,
              stopNames: draft.stopNames,
              createdAt: new Date().toISOString(),
              origin: "pal",
              planArea: draft.planArea,
            }, owner);
            if (saved) return;
            event.preventDefault();
            setNotice({ tone: "alert", message: "This device couldn't pass the draft to Plan. Try again." });
          }}
        >
          Open in Plan
        </IntentLink>
        {canUndo ? (
          <Button type="button" variant="ghost" aria-disabled={swapping !== null || undefined} onClick={undo}>
            <Undo2 size={16} aria-hidden="true" />
            Undo swap
          </Button>
        ) : null}
        <button type="button" className="palChatProposalDismiss pressable" onClick={onDismiss}>Dismiss</button>
      </div>
    </section>
  );
}
