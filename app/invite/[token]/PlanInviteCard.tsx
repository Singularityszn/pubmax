"use client";

import Link from "next/link";
import { useState, type CSSProperties } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { CalendarDays, ChevronDown, MapPin } from "lucide-react";
import InvitePageView from "@/components/plan/InvitePageView";
import { PintPriceBadge } from "@/components/PriceBadge";
import { buttonVariants } from "@/components/ui/buttonVariants";
import InviteMapLink from "@/components/plan/InviteMapLink";
import PlanInviteCalendar from "@/components/plan/PlanInviteCalendar";
import { useTimeVote } from "@/components/plan/PlanTimeVote";
import PlanInvitationChats from "@/components/plan/PlanInvitationChats";
import PlanInviteRsvp from "@/components/plan/PlanInviteRsvp";
import PlanStopDeal, { usePlanStopDeals } from "@/components/plan/PlanStopDeal";
import InviteMeetingChange from "@/components/plan/InviteMeetingChange";
import VibesPoster from "@/components/plan/VibesPoster";
import { trackEvent } from "@/lib/analytics";
import { formatMoneyPence, type PriceCurrency } from "@/lib/formatGbp";
import { selectedPlanBeer } from "@/lib/planDrinkServing";
import { planCurrency } from "@/lib/planRouteView";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { numberPlanStops } from "@/lib/planStopNumbers";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { closedPubLine } from "@/lib/verifiedClosedPubs";
import { planNewYearHoursNote, planStartWords } from "@/lib/planPresentation";
import type { PlanInviteRsvpSummary } from "@/lib/planInvite";
import { inviteDetails } from "@/lib/planInviteDetails";

type InviteDetails = ReturnType<typeof inviteDetails>;

function pubsLine(count: number, costPence: number | null, currency: PriceCurrency | null, beer?: string): string {
  const pubs = `${count} ${count === 1 ? "pub" : "pubs"}`;
  if (costPence === null || !currency) return pubs;
  return `${pubs}, ${formatMoneyPence(costPence, currency)} for a pint${beer ? ` of ${beer}` : ""}${count === 1 ? "" : " in each"}`;
}

export default function PlanInviteCard({ initial, hostHandle, token, hasCover, roomForFriend, rsvp }: {
  initial: InviteDetails;
  hostHandle: string;
  token: string;
  hasCover: boolean;
  /** Two seats were free: this guest may still take one. The guest list alone misses people who joined without a reply. */
  roomForFriend: boolean;
  /** Null when the replies could not be read. */
  rsvp: PlanInviteRsvpSummary | null;
}) {
  const [edited, saveEdit] = useState<InviteDetails | null>(null);
  const { data, options, problem, run } = useTimeVote(initial.id, token);
  const setEdited = (next: InviteDetails) => {
    saveEdit(next);
    void run();
  };
  const plan = edited ?? initial;
  const { stops, drink, costPence, alcoholOptionalLine } = plan;
  const hoursNote = planNewYearHoursNote(plan.startTime);
  const start = planStartWords(plan.startTime);
  // The numbers are the plan card's: the first stop is 1 (lib/planStopNumbers).
  const numbered = numberPlanStops(stops);
  const usesPintPrices = planUsesPintPrices(drink);
  const deals = usePlanStopDeals(numbered.map((stop) => stop.venueId).join(","), plan.startTime);
  // A move can change the pub and directions too. The ballot only carries the time.
  if (data && (!edited || data.confirmed) && Date.parse(data.startTime) !== Date.parse(plan.startTime)) {
    return <div className="invite__mat invite__mat--plan">
      <p role="status">The meeting time has changed. Check the latest Plan before you reply.</p>
      <button className={buttonVariants({ size: "large", shape: "pill" })} onClick={() => window.location.reload()}>
        Reload the invitation
      </button>
    </div>;
  }
  const meet = numbered.find((stop) => stop.position === plan.meetingPosition) ?? null;
  const open = numbered.filter((stop) => !stop.closure);
  const calendarStops = numbered.filter((stop) => !stop.shut && (!meet || meet.shut || stop.position >= meet.position));
  const directions = meet?.coordinates && !meet.shut
    ? venueDirectionsUrl({ lat: meet.coordinates[1], lng: meet.coordinates[0] }, null)
    : null;
  const canAddToCalendar = plan.canAddToCalendar && calendarStops.length > 0;

  return (
    <div className="invite__mat invite__mat--plan">
      {hasCover ? <div
        className="invite__cover"
        role="img"
        aria-label={`Cover for ${plan.title}`}
        style={{ "--invite-cover-image": `url("/api/plans/${encodeURIComponent(plan.id)}/cover?invite=${encodeURIComponent(token)}")` } as CSSProperties}
      /> : <div className="invite__cover invite__cover--art"><VibesPoster caption={start?.weekday.toUpperCase() ?? "PUB NIGHT"} going /></div>}

      <PlanInviteRsvp
        voting={!data && !problem ? "loading" : !!options}
        startTime={plan.startTime}
        onTimeConflict={run}
        token={token}
        planId={plan.id}
        title={plan.title}
        hostHandle={hostHandle}
        initialRsvp={rsvp}
        anchorVenueId={plan.anchorVenueId}
        nextPub={meet && !meet.shut && !meet.closure ? meet : undefined}
        onSaved={saved => setEdited(inviteDetails(saved, initial.stops))}
        canPassOn={plan.canAddToCalendar && roomForFriend}
        actions={directions || canAddToCalendar ? (
          <div className="invite__actions">
            {directions ? (
              <a className={buttonVariants({ size: "large", shape: "pill" })} href={directions} target="_blank" rel="noopener noreferrer">Directions</a>
            ) : null}
            {canAddToCalendar ? (
              <PlanInviteCalendar
                startTime={plan.startTime}
                durationMinutes={plan.event?.duration}
                plan={{
                  id: plan.id,
                  title: plan.title,
                  stops: calendarStops.map(({ venueName, address }) => ({ name: venueName, address: address ?? undefined })),
                }}
              />
            ) : null}
          </div>
        ) : null}
        pubs={
          <details className="invite__more">
            <summary>
              <span>{pubsLine(open.length || numbered.length, costPence, planCurrency(open), selectedPlanBeer(drink)?.label)}</span>
              <ChevronDown size={ICON_SIZE.inline} aria-hidden="true" />
            </summary>
            <ol className="invite__stops" aria-label="The pubs, in order">
              {numbered.map((stop) => (
                <li className="invite__stop" key={`${stop.position}-${stop.venueId}`}>
                  <span className="invite__stopPosition">{stop.number}</span>
                  <div className="invite__stopName">
                    <span>{stop.venueName}</span>
                    {stop.closure ? <small>{stop.closure}</small> : null}
                    {stop.drinkReport ? <small>{stop.drinkReport}</small> : null}
                    {stop.closure ? null : <PlanStopDeal small deal={deals.get(stop.venueId)} />}
                  </div>
                  {usesPintPrices && stop.listedPint ? (
                    <PintPriceBadge className="invite__stopPrice" priceGbp={stop.listedPint.pence / 100} venueId={stop.venueId} place={stop.coordinates && { lat: stop.coordinates[1], lng: stop.coordinates[0] }} />
                  ) : null}
                </li>
              ))}
            </ol>
            <InviteMapLink venueIds={numbered.map((stop) => stop.venueId)} drink={drink} />
          </details>
        }
      >
        {(directionsBelow) => (
          <>
            <p className="invite__fact invite__start">
              <CalendarDays size={ICON_SIZE.inline} aria-hidden="true" />
              <span>{options ? "Time up for a vote" : start?.line ?? "Time to be confirmed"}</span>
            </p>
            {options}
            {!options && problem && <button className="inviteRsvp__textButton" type="button" onClick={() => void run()}>Check meeting time again</button>}
            {data?.confirmed && <p role="status">The host has chosen the time. Please confirm your reply below.</p>}
            {meet ? (
              <div className="invite__meet">
                <InviteMeetingChange key={plan.id} planId={plan.id} venueId={meet.venueId} startTime={plan.startTime} />
                <div className="invite__fact">
                  <MapPin size={ICON_SIZE.inline} aria-hidden="true" />
                  <div className="invite__place">
                    <p className="invite__meetName">{meet.shut ? closedPubLine(meet.venueName, meet.shut) : meet.coordinates ? (
                      <Link<string> className="invite__meetMap" href={venueMapUrl(meet.venueId)} prefetch={false} aria-label={`${meet.venueName}, see it on the map`} onClick={() => trackEvent("invite_map_opened")}>{meet.venueName}</Link>
                    ) : meet.venueName}</p>
                    {meet.shut ? <p className="invite__meetAddress">Ask your host where to meet instead.</p> : null}
                    {meet.address && !meet.shut ? <p className="invite__meetAddress">{meet.address}</p> : null}
                  </div>
                  {directions && !directionsBelow ? (
                    <a className="invite__meetDirections" href={directions} target="_blank" rel="noopener noreferrer">Directions</a>
                  ) : null}
                </div>
              </div>
            ) : null}
            {plan.event ? <p className="invite__softNote">{plan.event.label}</p> : null}
            {hoursNote ? <p className="invite__softNote">{hoursNote}</p> : null}
            {plan.note ? <p className="invite__softNote">{plan.note}</p> : null}
            {alcoholOptionalLine ? <p className="invite__softNote">{alcoholOptionalLine}</p> : null}
          </>
        )}
      </PlanInviteRsvp>
      <PlanInvitationChats planId={plan.id} />
      <InvitePageView hasRsvps={Boolean(rsvp?.guests.length)} />
    </div>
  );
}
