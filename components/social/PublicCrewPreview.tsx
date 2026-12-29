"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { Beer, CalendarDays, Clock3, MapPin, Send, UserRoundCheck, UserRoundPlus, UsersRound } from "lucide-react";
import { useState } from "react";

import SparePlacesArt from "@/components/plan/SparePlacesArt";
import { NightFaces, NightFact, NightNote, NightScreen, NightSheet } from "@/components/plan/nightScreen";
import type { CrawlJoinState } from "@/components/social/CrawlJoinAction";
import ReportPerson from "@/components/social/ReportPerson";
import { Button } from "@/components/ui/button";
import { displayHandle } from "@/lib/handleDisplay";
import { stillTrueHeadcountLines } from "@/lib/openCrawl";
import { formatOpenCrawlShareSpendBand } from "@/lib/openCrawlShareCard";
import { nightWhen } from "@/lib/repeatNight";
import type { SocialCrewPreviewDTO, SocialCrewPublicPreviewDTO } from "@/lib/socialCrew";
import { hostTeamLabel, isQuizNight, placesForGuests } from "@/lib/sparePlaces";
import { closedPubLine } from "@/lib/verifiedClosedPubs";

export type SharedCrawlPreview = SocialCrewPreviewDTO & { crewId: string };

function headline(left: number | null, joinState: CrawlJoinState, closed: boolean, host: string, title: string, quiz: boolean): string {
  if (joinState === "declined") return "No place this time";
  if (left === 0) return "No places left";
  if (joinState === "pending") return `${host}’s got your request`;
  if (closed) return "Places closed";
  return left === null ? title : placesForGuests(left, quiz);
}

function answerLine(left: number | null, joinState: CrawlJoinState, closed: boolean, host: string): string {
  if (joinState === "declined") return "Your other plans haven’t changed.";
  if (joinState === "pending") return left === 0
    ? `It’s full for now. Your request stays with ${host} in case a place comes up.`
    : `Your place is pending. Check back here for ${host}’s answer.`;
  return closed ? `${host} isn’t taking requests.` : "Everyone’s in. This one’s full.";
}

/** The first thing to know about the pub is whether it has closed. */
function PreviewPub({ preview }: { preview: SocialCrewPublicPreviewDTO | SharedCrawlPreview }) {
  const name = preview.kind === "public" ? preview.meetingPoint.name : preview.stopVenueName;
  const area = preview.kind === "public" ? preview.area : null;
  if (!name) return null;
  if (preview.meetingPubClosure) return <NightFact icon={MapPin} title={closedPubLine(name, preview.meetingPubClosure)} />;
  return <NightFact icon={MapPin} title={name} detail={area ? (area.relation === "inside" ? area.name : `Near ${area.name}`) : undefined} />;
}

/** What someone outside the group sees: the night, the places, and one way to ask. */
export default function PublicCrewPreview({ preview, joinState, busy, problem, onAskToJoin, onCancel }: {
  preview: SocialCrewPublicPreviewDTO | SharedCrawlPreview;
  joinState: CrawlJoinState;
  busy: boolean;
  problem: string;
  onAskToJoin: () => void;
  onCancel?: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const open = preview.kind === "public" ? preview : null;
  const host = preview.hostHandle ? displayHandle(preview.hostHandle) : "The host";
  const quiz = isQuizNight({ title: preview.title, tags: open?.tags });
  const left = open?.placesLeft ?? null;
  const closed = preview.acceptsRequests === false;
  const canAsk = joinState === "none" && !closed && left !== 0;
  const pub = open?.meetingPoint.name ?? (preview.kind === "preview" ? preview.stopVenueName : null);
  const when = nightWhen(preview.startsAt);
  const title = headline(left, joinState, closed, host, preview.title, quiz);
  const here = open?.stillTrue ? stillTrueHeadcountLines({ saidYes: null, markedHere: open.stillTrue.markedHere }) : [];
  const message = open?.message ? <q className="nightScreen__quote">{open.message}</q> : null;

  return (
    <>
      <NightScreen
        back={open ? { href: "/tonight", label: "Vibes" } : { href: "/social", label: "Social" }}
        status={title === preview.title ? undefined : { icon: UsersRound, label: preview.title }}
        art={<SparePlacesArt quiz={quiz} />}
        lead={preview.hostHandle ? <><NightFaces count={1} />{hostTeamLabel(preview.hostHandle, quiz)}</> : null}
        title={title}
        actions={<>
          {problem ? <p role="alert">{problem}</p> : null}
          {canAsk ? (
            <Button size="large" shape="pill" data-primary-action="" disabled={busy} onClick={() => setAsking(true)}>
              <UserRoundPlus size={ICON_SIZE.inline} aria-hidden="true" />{busy ? "Sending…" : "Ask to join"}
            </Button>
          ) : (
            <div role="status">
              <NightNote icon={joinState === "pending" ? Clock3 : UsersRound} tone="panel">
                {answerLine(left, joinState, closed, host)}
              </NightNote>
            </div>
          )}
          {joinState === "pending" && onCancel
            ? <button type="button" className="nightAction" disabled={busy} onClick={onCancel}>Cancel request</button> : null}
        </>}
      >
        <div className="nightScreen__facts">
          <PreviewPub preview={preview} />
          <NightFact icon={CalendarDays} title={when} />
          {open?.spendBand ? <p className="nightScreen__cost"><Beer size={ICON_SIZE.inline} aria-hidden="true" />{formatOpenCrawlShareSpendBand(open.spendBand)}</p> : null}
          {here.map((line) => <p key={line} className="nightScreen__soft">{line}</p>)}
        </div>
        {message ? <div className="nightScreen__rule">{message}</div> : null}
      </NightScreen>
      {preview.hostHandle ? <ReportPerson handles={[preview.hostHandle]} /> : null}

      {asking && canAsk ? (
        <NightSheet title={`Ask ${host} to join?`} onClose={() => setAsking(false)} actions={<>
          <Button size="large" shape="pill" disabled={busy} onClick={() => { setAsking(false); onAskToJoin(); }}>
            <Send size={ICON_SIZE.inline} aria-hidden="true" />Send request
          </Button>
          <button type="button" className="nightAction" onClick={() => setAsking(false)}>Cancel</button>
        </>}>
          <div className="nightSheet__card">
            <strong>{pub ?? preview.title}</strong>
            <p>{when}</p>
            {message}
          </div>
          <NightNote icon={UserRoundCheck}>{host} will see your profile and decide.</NightNote>
        </NightSheet>
      ) : null}
    </>
  );
}
