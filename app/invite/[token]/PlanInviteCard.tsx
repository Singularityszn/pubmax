"use client";

import { useState, type CSSProperties } from "react";
import RouteThumbnail from "@/components/crawls/RouteThumbnail";
import WalkFrame from "./WalkFrame";
import InvitePageView from "@/components/plan/InvitePageView";
import { PintPriceBadge } from "@/components/PriceBadge";
import PlanInviteCalendar from "@/components/plan/PlanInviteCalendar";
import PlanInviteRsvp from "@/components/plan/PlanInviteRsvp";
import InviteMeetingChange from "@/components/plan/InviteMeetingChange";
import VenueImage from "@/components/media/VenueImage";
import PlanCoverArtwork from "@/components/plan/PlanCoverArtwork";
import { formatObservedDate } from "@/lib/dataFreshnessFormat";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { numberPlanStops } from "@/lib/planStopNumbers";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { closedPubLine } from "@/lib/verifiedClosedPubs";
import { formatPlanStartLabel } from "@/lib/planPresentation";
import type { PlanInviteRsvpSummary } from "@/lib/planInvite";
import { inviteDetails } from "@/lib/planInviteDetails";
import type { ReactionSummary } from "@/lib/reactions";

type InviteDetails = ReturnType<typeof inviteDetails>;

export default function PlanInviteCard({ initial, hostHandle, token, hasCover, summaries }: {
  initial: InviteDetails;
  hostHandle: string;
  token: string;
  hasCover: boolean;
  summaries: { rsvp: PlanInviteRsvpSummary; rsvpAvailable: boolean; reactions: ReactionSummary };
}) {
  const [edited, setEdited] = useState<InviteDetails | null>(null);
  const plan = edited ?? initial;
  const { stops, drink, costPerHead, alcoholOptionalLine } = plan;
  const startLabel = formatPlanStartLabel(plan.startTime, "long");
  // Each drawn point keeps its place in the stop list, so the pin numbers match
  // the numbered stops below even when a stop has no coordinates.
  // The numbers are the plan card's: the first stop is 1 (lib/planStopNumbers).
  const numbered = numberPlanStops(stops);
  const routeStops = numbered.flatMap((stop) =>
    stop.coordinates ? [{ point: stop.coordinates, number: stop.number }] : [],
  );
  const routePoints = routeStops.map((entry) => entry.point);
  const usesPintPrices = planUsesPintPrices(drink);
  const meet = numbered.find((stop) => stop.position === plan.meetingPosition) ?? null;
  const open = numbered.filter((stop) => !stop.closure);
  const calendarStops = numbered.filter((stop) => !stop.shut && (!meet || meet.shut || stop.position >= meet.position));

  return (
    <div className="invite__mat invite__mat--plan">
      <header className="invite__host">
        <div className="invite__kicker">
          <span className="invite__edition">You&rsquo;re invited</span>
        </div>
        <p className="invite__eyebrow">Hosted by {hostHandle}</p>
        <h1 className="invite__title">{plan.title}</h1>
        <p className="invite__start">{startLabel}</p>
        {plan.note ? <p className="invite__softNote">{plan.note}</p> : null}
        {meet ? (
          <div className="invite__meet">
            <InviteMeetingChange key={plan.id} planId={plan.id} venueId={meet.venueId} startTime={plan.startTime} />
            <p className="invite__meetName">{meet.shut ? closedPubLine(meet.venueName, meet.shut) : `Meet at ${meet.venueName}`}</p>
            {meet.shut ? <p className="invite__meetAddress">Ask your host where to meet instead.</p> : null}
            {meet.address && !meet.shut ? <p className="invite__meetAddress">{meet.address}</p> : null}
            {meet.coordinates && !meet.shut ? (
              <a
                className="invite__meetDirections"
                href={venueDirectionsUrl({ lat: meet.coordinates[1], lng: meet.coordinates[0] }, null)}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open directions
              </a>
            ) : null}
          </div>
        ) : null}
        {costPerHead ? <p className="invite__spend">{costPerHead}</p> : null}
        {costPerHead ? <p className="invite__softNote">One pint per person at each {open.length < numbered.length ? "pub that is open" : "stop"}.</p> : null}
        {alcoholOptionalLine ? (
          <p className="invite__softNote">{alcoholOptionalLine}</p>
        ) : null}
      </header>

      <section className="invite__reply" aria-labelledby="invite-reply-heading">
        <h2 id="invite-reply-heading">Can you make it?</h2>
        <PlanInviteRsvp
          token={token}
          planId={plan.id}
          initialRsvp={summaries.rsvpAvailable ? summaries.rsvp : null}
          initialReactions={summaries.reactions}
          venueIds={numbered.map((stop) => stop.venueId)}
          drink={drink}
          anchorVenueId={plan.anchorVenueId}
          onSaved={saved => setEdited(inviteDetails(saved, initial.stops))}
        />
      </section>

      <div className="invite__extras">
        {plan.canAddToCalendar && calendarStops.length > 0 ? (
          <PlanInviteCalendar
            startTime={plan.startTime}
            plan={{
              id: plan.id,
              title: plan.title,
              stops: calendarStops.map(({ venueName, address }) => ({
                name: venueName,
                address: address ?? undefined,
              })),
            }}
          />
        ) : null}
        {hasCover ? <div
          className="invite__cover"
          role="img"
          aria-label={`${plan.title} crawl cover`}
          style={{ "--invite-cover-image": `url("/api/plans/${encodeURIComponent(plan.id)}/cover?invite=${encodeURIComponent(token)}")` } as CSSProperties}
        /> : meet?.imageUrl ? <div className="invite__cover invite__cover--photo">
          <VenueImage sources={[{ url: meet.imageUrl, provenance: "chain" }]} alt={`${meet.venueName}`} fill frame="cover" fit="cover" unavailableFallback={<PlanCoverArtwork />} sizes="(max-width: 640px) 100vw, 560px" maxWidth={1080} credit="icon" priority />
        </div> : <div className="invite__cover invite__cover--art" role="img" aria-label={`${plan.title} crawl cover`}><PlanCoverArtwork /></div>}
      </div>

      <div className="invite__route">
        <ol className="invite__stops invite__timeline" aria-label="The stops">
          {numbered.map((stop) => (
            <li className="invite__stop" key={`${stop.position}-${stop.venueId}`}>
              <span className="invite__stopPosition">{stop.number}</span>
              <div className="invite__stopName">
                <span>{stop.venueName}</span>
                {stop.closure ? <small>{stop.closure}</small> : null}
                {stop.drinkReport ? <small>{stop.drinkReport}</small> : null}
                {stop.listedPint?.observedAt && Number.isFinite(Date.parse(stop.listedPint.observedAt)) ? (
                  <small>Pint · <time dateTime={stop.listedPint.observedAt}>{formatObservedDate(new Date(stop.listedPint.observedAt))}</time></small>
                ) : null}
              </div>
              {usesPintPrices && stop.listedPint ? (
                <PintPriceBadge className="invite__stopPrice" priceGbp={stop.listedPint.pence / 100} venueId={stop.venueId} place={stop.coordinates && { lat: stop.coordinates[1], lng: stop.coordinates[0] }} />
              ) : null}
            </li>
          ))}
        </ol>

        {routePoints.length >= 2 ? (
          <WalkFrame>
            <RouteThumbnail
              walk
              className="invite__thumb"
              points={routePoints}
              stopNumbers={routeStops.map((entry) => entry.number)}
              label={`Route shape for ${plan.title}`}
            />
            <p className="invite__thumbNote">
              Straight lines between stops, not a walking route.
            </p>
          </WalkFrame>
        ) : null}
      </div>
      <InvitePageView hasRsvps={summaries.rsvp.guests.length > 0} />
    </div>
  );
}
