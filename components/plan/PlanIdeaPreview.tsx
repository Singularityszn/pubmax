"use client";

import Link from "next/link";
import { Check, Eye, EyeOff, Footprints, LockKeyhole, MapPin } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { currencyForVenueId, formatMoneyPence } from "@/lib/formatGbp";
import { ICON_SIZE } from "@/lib/iconScale";
import { PLAN_ACCESSIBILITY_NEEDS } from "@/lib/planIntake";
import { PLAN_IDEA_LABELS, type PlanIdea } from "@/lib/planIdeas";
import { routeStopPricePence, walkMinutesBetween, type MeasuredLegMinutes, type RouteViewStop } from "@/lib/planRouteView";

import "./planIdeaPreview.css";

type PlanIdeaTotal = { amount: string; isPint: boolean } | null;

function ideaSummary(idea: PlanIdea, currency: ReturnType<typeof currencyForVenueId>, total: PlanIdeaTotal): string {
  const amount = total ? `${total.amount} each for ${total.isPint ? "pints" : "drinks"}`
    : idea.pricePence === null ? null : `${formatMoneyPence(idea.pricePence, currency)} each for pints`;
  return [amount, `About ${idea.walkMinutes} min walking`].filter(Boolean).join(" · ");
}

export default function PlanIdeaPreview({ ideas, selected, total, stops, measured, mystery, revealed, busy, onSelect, onReveal, onExit, opener, walkFallback }: {
  ideas: readonly PlanIdea[];
  selected: number;
  /** The chosen route's total, as the page shows it. It counts an area estimate, which the server's figure leaves out. */
  total: PlanIdeaTotal;
  stops: readonly RouteViewStop[];
  measured: MeasuredLegMinutes;
  mystery: boolean;
  revealed: boolean;
  busy: boolean;
  onSelect: (index: number) => void;
  onReveal: () => void;
  onExit: () => void;
  opener: ReactNode;
  walkFallback: (index: number) => number | null;
}) {
  const active = ideas[selected];
  const hidden = mystery && !revealed;
  const access = PLAN_ACCESSIBILITY_NEEDS.filter(({ id }) => active?.access.includes(id));
  const currency = currencyForVenueId(stops[0]?.venueId ?? "");
  return <section className="planIdea" aria-label="Night ideas">
    <div className="planIdea__choices">
      {ideas.length > 1 && <div className="planIdea__options" role="group" aria-label="Choose a night">
        {ideas.map((idea, index) => <button key={idea.kind} type="button" disabled={busy} aria-pressed={selected === index} onClick={() => onSelect(index)}>
          <span><strong>{PLAN_IDEA_LABELS[idea.kind]}</strong>
            <small>{ideaSummary(idea, currency, selected === index ? total : null)}</small>
          </span>
          {selected === index && <Check size={ICON_SIZE.inline} aria-hidden="true" />}
        </button>)}
      </div>}
      {active && ideas.length === 1 && <strong>{PLAN_IDEA_LABELS[active.kind]}</strong>}
      <div className="planIdea__notes" role="status">
        {active?.walkLimit !== undefined && <p>Walking limit · {active.walkLimit} min between pubs in total</p>}
        {active?.straightLine && <p>Some walks use straight-line distances. Allow extra time.</p>}
        {access.length > 0 && <p>At every pub · {access.map(({ label }) => label).join(" · ")}. Check access on the walk.</p>}
        {active && ["pool", "darts", "garden", "stories", "sports"].includes(active.kind) && <p>Stop {active.position + 1} · {PLAN_IDEA_LABELS[active.kind]}</p>}
        {active?.foodPosition !== undefined && <p>Stop {active.foodPosition + 1} · Food listed. Check kitchen times.</p>}
        {active?.menuWarning && <p>{active.menuWarning}</p>}
        <p>Check opening times, access and availability. Prices cover drinks only.</p>
      </div>
    </div>
    {mystery && <div className="planIdea__preview">
      {hidden && <>
        {opener}
        <ol className="planIdea__stops" aria-label="Mystery stops">
          {stops.map((stop, index) => {
            const price = routeStopPricePence(stop);
            const minutes = index ? walkMinutesBetween(stops[index - 1]!, stop, measured) ?? active?.legMinutes[index] : null;
            const estimate = index && minutes == null ? walkFallback(index) : null;
            return <li key={stop.venueId}>
              {index ? <LockKeyhole size={ICON_SIZE.inline} aria-hidden="true" /> : <MapPin size={ICON_SIZE.inline} aria-hidden="true" />}
              <span>{index ? <strong>Stop {index + 1}</strong> : <Link prefetch={false} href={`/pubs/${encodeURIComponent(stop.venueId)}`}>{stop.venueName}</Link>}
                {index > 0 && <small><Footprints size={ICON_SIZE.inline} aria-hidden="true" /> {minutes != null ? `About ${minutes} min`
                  : estimate === null ? "Walk time unknown" : `About ${estimate} min · straight line`}</small>}
              </span>
              <span>{price === null ? "Price unknown" : formatMoneyPence(price, currency)}</span>
            </li>;
          })}
        </ol>
      </>}
      <div className="planIdea__controls">
        <Button type="button" shape="pill" variant="secondary" disabled={busy} onClick={onReveal}>
          {revealed ? <EyeOff size={ICON_SIZE.inline} aria-hidden="true" /> : <Eye size={ICON_SIZE.inline} aria-hidden="true" />}
          {revealed ? "Hide later stops" : "Reveal all"}
        </Button>
        <Button type="button" shape="pill" variant="ghost" disabled={busy} onClick={onExit}>Exit mystery</Button>
      </div>
      <p className="planIdea__notes">Friends can reveal all the stops at any time.</p>
    </div>}
  </section>;
}
