"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { CalendarDays, MapPin, Navigation, UsersRound } from "lucide-react";
import { useState } from "react";

import SparePlacesArt from "@/components/plan/SparePlacesArt";
import { NightFaces, NightFact, NightScreen, NightSheet } from "@/components/plan/nightScreen";
import { useMeetingPub } from "@/components/social/useMeetingPub";
import { Button } from "@/components/ui/button";
import { displayHandle } from "@/lib/handleDisplay";
import type { OpenCrawlDetails } from "@/lib/openCrawl";
import { planStopsAhead } from "@/lib/planStopsAhead";
import { nightWhen } from "@/lib/repeatNight";
import type { SocialCrewPageDTO } from "@/lib/socialCrew";
import { hostTeamLabel, isQuizNight } from "@/lib/sparePlaces";
import { closedPubLine } from "@/lib/verifiedClosedPubs";
import { venueDirectionsUrl } from "@/lib/venueJourney";

/** The accepted guest's own screen. The meeting note is here and on no public page. */
export default function CrewJoined({ crew, openCrawl, busy, onLeave }: {
  crew: SocialCrewPageDTO; openCrawl: OpenCrawlDetails; busy: boolean; onLeave: () => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const pub = useMeetingPub(openCrawl.meetingVenueId);
  const closure = planStopsAhead(crew.plan, crew.plan.stops)
    .find((stop) => stop.venueId === openCrawl.meetingVenueId)?.shut ?? null;
  const quiz = isQuizNight({ title: crew.title, tags: openCrawl.tags });
  const team = quiz ? "team" : "group";
  const host = displayHandle(crew.owner.handle);
  const note = crew.meetingNote?.note;
  return (
    <>
      <NightScreen
        back={{ href: "/tonight", label: "Vibes" }}
        status={{ icon: UsersRound, label: crew.title }}
        art={<SparePlacesArt quiz={quiz} />}
        lead={<><NightFaces count={1} />{hostTeamLabel(crew.owner.handle, quiz)}</>}
        title="You’re in"
        actions={<>
          {pub?.point && !closure ? (
            <Button asChild size="large" shape="pill" data-primary-action="">
              <a href={venueDirectionsUrl(pub.point, null)} target="_blank" rel="noopener noreferrer">
                <Navigation size={ICON_SIZE.inline} aria-hidden="true" />Get directions
              </a>
            </Button>
          ) : null}
          <button type="button" className="nightAction" disabled={busy} onClick={() => setLeaving(true)}>Leave the {team}</button>
        </>}
      >
        <div className="nightScreen__facts">
          <NightFact icon={MapPin} title={closure ? closedPubLine(openCrawl.meetingVenueName, closure) : openCrawl.meetingVenueName} detail={closure ? undefined : pub?.area} />
          <NightFact icon={CalendarDays} title={nightWhen(crew.startsAt)} />
        </div>
        {note ? (
          <div className="nightNote nightNote--panel">
            <UsersRound size={20} aria-hidden="true" />
            <span className="nightFact__words"><span>{host}’s meeting note</span><strong>{note}</strong></span>
          </div>
        ) : null}
      </NightScreen>
      {leaving ? (
        <NightSheet title={`Leave the ${team}?`} onClose={() => setLeaving(false)} actions={<>
          <Button size="large" shape="pill" disabled={busy} onClick={() => { setLeaving(false); onLeave(); }}>Leave {team}</Button>
          <button type="button" className="nightAction" onClick={() => setLeaving(false)}>{quiz ? "Stay on the team" : "Stay in the group"}</button>
        </>}>
          <p>{host} will see that your place is free.</p>
        </NightSheet>
      ) : null}
    </>
  );
}
