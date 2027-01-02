"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronDown } from "lucide-react";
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
import InvitePhoto from "@/components/plan/InvitePhoto";
import PlacePhoto from "@/components/listing/PlacePhoto";
import type { PlacePhoto as Photo } from "@/components/listing/placePhotoRules";
import VenueImage from "@/components/media/VenueImage";
import { trackEvent } from "@/lib/analytics";
import { formatMoneyPence, type PriceCurrency } from "@/lib/formatGbp";
import { selectedPlanBeer } from "@/lib/planDrinkServing";
import { planCurrency } from "@/lib/planRouteView";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { numberPlanStops } from "@/lib/planStopNumbers";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { fullPostcodeOutward } from "@/lib/venuePermalinkSlug";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { closedPubLine } from "@/lib/verifiedClosedPubs";
import { planNewYearHoursNote, planStartWords } from "@/lib/planPresentation";
import { titleNamesMeetingPub, type PlanInviteRsvpSummary } from "@/lib/planInvite";
import { inviteDetails } from "@/lib/planInviteDetails";

type InviteDetails = ReturnType<typeof inviteDetails>;

function meetingDistrict(meet: InviteDetails["stops"][number] | null) {
  if (!meet?.address || meet.shut) return null;
  const district = fullPostcodeOutward(meet.address);
  return district ? `, ${district.toUpperCase()}` : null;
}

function pubsLine(count: number, costPence: number | null, currency: PriceCurrency | null, beer?: string): string {
  const pubs = `${count} ${count === 1 ? "pub" : "pubs"}`;
  if (costPence === null || !currency) return pubs;
  return `${pubs}, ${formatMoneyPence(costPence, currency)} for a pint${beer ? ` of ${beer}` : ""}${count === 1 ? "" : " in each"}`;
}

function inviteStops(plan: InviteDetails) {
  const numbered = numberPlanStops(plan.stops);
  const meet = numbered.find((stop) => stop.position === plan.meetingPosition) ?? null;
  const open = numbered.filter((stop) => !stop.closure);
  const nextPub = meet && !meet.shut && !meet.closure
    ? { venueId: meet.venueId, venueName: meet.venueName, onlyStop: numbered.length === 1 }
    : undefined;
  const single = nextPub?.onlyStop ? meet : null;
  const named = single && titleNamesMeetingPub(plan.title, single.venueName);
  const summary = pubsLine(open.length || numbered.length, plan.costPence, planCurrency(open), selectedPlanBeer(plan.drink)?.label);
  const calendarStops = numbered.filter((stop) => !stop.shut && (!meet || meet.shut || stop.position >= meet.position));
  const directions = meet?.coordinates && !meet.shut
    ? venueDirectionsUrl({ lat: meet.coordinates[1], lng: meet.coordinates[0] }, null)
    : null;
  return { numbered, meet, nextPub, single, named, summary, calendarStops, directions };
}

export default function PlanInviteCard({ initial, hostHandle, token, hasCover, roomForFriend, meetingPhoto, rsvp }: {
  initial: InviteDetails;
  hostHandle: string;
  token: string;
  hasCover: boolean;
  /** Two seats were free: this guest may still take one. The guest list alone misses people who joined without a reply. */
  roomForFriend: boolean;
  meetingPhoto?: { venueId: string; photo: Photo | null; url?: string | null } | null;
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
  const { drink, costPence, alcoholOptionalLine } = plan;
  const hoursNote = planNewYearHoursNote(plan.startTime);
  const start = planStartWords(plan.startTime);
  const { numbered, meet, nextPub, single, named, summary, calendarStops, directions } = inviteStops(plan);
  const usesPintPrices = planUsesPintPrices(drink);
  const deals = usePlanStopDeals(numbered.map((stop) => stop.venueId).join(","), plan.startTime);
  // A move can change the pub and directions too. The ballot only carries the time.
  if (data && (!edited || data.confirmed) && Date.parse(data.startTime) !== Date.parse(plan.startTime)) {
    return <div className="invite__mat invite__mat--plan">
      <p role="status">The meeting time has changed. Check it before you reply.</p>
      <button className={buttonVariants({ size: "large", shape: "pill" })} onClick={() => window.location.reload()}>
        Show the new time
      </button>
    </div>;
  }
  const picture = meet && !meet.shut && meet.venueId === meetingPhoto?.venueId ? meetingPhoto : null;
  const sizes = "(min-width: 600px) 560px, calc(100vw - 2rem)";
  const canAddToCalendar = plan.canAddToCalendar && calendarStops.length > 0;

  return (
    <div className="invite__mat invite__mat--plan">
      <InvitePhoto key={picture?.venueId} className="invite__picture">
        {hasCover ? (
          <div className="invite__cover">
            <Image fill src={`/api/plans/${encodeURIComponent(plan.id)}/cover?invite=${encodeURIComponent(token)}`}
              alt={`Cover for ${plan.title}`} unoptimized loading="eager" />
          </div>
        ) : picture?.photo ? (
          <PlacePhoto photo={picture.photo} sizes={sizes} priority />
        ) : picture?.url && meet ? (
          <div className="invite__cover">
            <VenueImage sources={[{ url: picture.url, provenance: "chain" }]} alt={meet.venueName}
              fill frame="cover" fit="cover" sizes={sizes} maxWidth={1080} credit="label" priority />
          </div>
        ) : null}
      </InvitePhoto>

      <PlanInviteRsvp
        voting={!data && !problem ? "loading" : !!options}
        ended={plan.over}
        startTime={plan.startTime}
        onTimeConflict={run}
        token={token}
        planId={plan.id}
        title={plan.title}
        hostHandle={hostHandle}
        initialRsvp={rsvp}
        anchorVenueId={plan.anchorVenueId}
        nextPub={nextPub}
        onSaved={saved => setEdited(inviteDetails(saved, initial.stops))}
        canPassOn={plan.canAddToCalendar && roomForFriend}
        actions={directions || canAddToCalendar ? (
          <div className="invite__actions">
            {directions ? (
              <a className={buttonVariants({ size: "large", shape: "pill" })} href={directions} target="_blank" rel="noopener noreferrer">Directions</a>
            ) : null}
            {canAddToCalendar ? (
              <PlanInviteCalendar
                token={token}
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
        pubs={single ? <>
          {costPence !== null && <p>{summary}</p>}
          {single.drinkReport && <p>{single.drinkReport}</p>}
          <PlanStopDeal small deal={deals.get(single.venueId)} />
          {!single.coordinates && <InviteMapLink venueIds={[single.venueId]} drink={drink} />}
        </> :
          <details className="invite__more">
            <summary>
              <span>{summary}</span>
              <ChevronDown size={ICON_SIZE.inline} aria-hidden="true" />
            </summary>
            <ol className="invite__stops" aria-label="The pubs, in order">
              {numbered.map((stop) => (
                <li className="invite__stop" key={`${stop.position}-${stop.venueId}`}>
                  <span className="invite__stopPosition">{stop.number}</span>
                  <div className="invite__stopName">
                    <span>{stop.venueName}</span>
                    {stop === meet && !stop.shut && stop.address ? <small>{stop.address}</small> : null}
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
        {(directionsBelow, answered) => (
          <>
            <p className="invite__start">
              {options ? "Vote on a time" : start?.line ?? "Time not set yet"}
              {!single && meetingDistrict(meet)}
            </p>
            {options}
            {!options && problem && <button className="inviteRsvp__textButton" type="button" onClick={() => void run()}>Check the time again</button>}
            {data?.confirmed && <p role="status">The host has set the time. Can you still make it?</p>}
            {meet ? (
              <div className="invite__meet">
                <InviteMeetingChange key={plan.id} planId={plan.id} venueId={meet.venueId} startTime={plan.startTime} />
                <div className="invite__fact">
                  <div className="invite__place">
                    <p className="invite__meetName">{meet.shut ? closedPubLine(meet.venueName, meet.shut) : meet.coordinates ? (
                      <Link<string> className="invite__meetMap" href={venueMapUrl(meet.venueId)} prefetch={false}
                        aria-label={`${meet.venueName}, open on the map`} onClick={() => trackEvent("invite_map_opened")}>
                        {named && !answered ? "Open on the map" : meet.venueName}
                      </Link>
                    ) : named && !answered ? null : meet.venueName}</p>
                    {single?.address && <p className="invite__meetAddress">{single.address}</p>}
                    {meet.shut ? <p className="invite__meetAddress">Ask your host where to meet.</p> : null}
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
