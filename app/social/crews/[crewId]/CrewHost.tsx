"use client";

import type { Route } from "next";
import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { Armchair, CircleCheck, Clock3, Globe2, LockKeyhole, UserRoundCheck, UsersRound, X } from "lucide-react";
import { useState, type Ref } from "react";

import SparePlacesArt from "@/components/plan/SparePlacesArt";
import { NightFaces, NightFact, NightNote, NightScreen, NightSeats, NightSheet, NightSummary } from "@/components/plan/nightScreen";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { CREW_MEETING_NOTE_MAX, type CrewMeetingNote } from "@/lib/crewMeetingNote";
import { displayHandle } from "@/lib/handleDisplay";
import { openCrawlPlacesLeft, openCrawlPlacesLine, type OpenCrawlDetails } from "@/lib/openCrawl";
import { nightWhen } from "@/lib/repeatNight";
import type { SocialCrewJoinRequestDTO, SocialCrewPageDTO } from "@/lib/socialCrew";
import { crewPath } from "@/lib/socialCrewsUi";
import { isQuizNight, requestsTitle } from "@/lib/sparePlaces";

export type CrewRequests = { items: SocialCrewJoinRequestDTO[]; hasMore: boolean; status: "idle" | "loading" | "ready" | "error" };

/** The host's own screen for a night in Vibes: how many places are left, and who has asked. */
export default function CrewHost({ crew, openCrawl, requests, reviewing, busy, said, problem, titleRef, onDecide, onRetry, onTakeRequests, onSaveNote }: {
  crew: SocialCrewPageDTO; openCrawl: OpenCrawlDetails; requests: CrewRequests;
  /** The list of requests is its own screen. */
  reviewing: boolean;
  busy: boolean;
  said: string;
  problem: string;
  titleRef: Ref<HTMLHeadingElement>;
  onDecide: (request: SocialCrewJoinRequestDTO, decision: "accept" | "decline") => void;
  onRetry: () => void;
  onTakeRequests: (acceptsRequests: boolean) => void;
  onSaveNote: (note: string, revision: number) => Promise<void>;
}) {
  const [sheet, setSheet] = useState<"close" | "note" | null>(null);
  const quiz = isQuizNight({ title: crew.title, tags: openCrawl.tags });
  const team = quiz ? "team" : "group";
  const going = crew.occupiedPlaces ?? crew.members.length;
  const left = openCrawlPlacesLeft({ capacity: openCrawl.capacity, memberCount: going });
  // Only the owner reads the settings. A co-host answers requests and changes nothing else.
  const closed = crew.admission?.acceptsRequests === false;
  const note = crew.viewer.role === "owner" ? crew.meetingNote : undefined;
  const { items, status } = requests;
  const waiting = status === "ready" ? items.length : 0;

  // A full night takes no requests and is already off Vibes.
  const toggle = !crew.admission || (left === 0 && !closed) ? null : closed
    ? <button type="button" className="nightAction" disabled={busy} onClick={() => onTakeRequests(true)}>Take requests again</button>
    : <button type="button" className="nightAction" disabled={busy} onClick={() => setSheet("close")}>Stop taking requests</button>;

  const answer = problem ? <p role="alert">{problem}</p> : said ? <p className="nightNote" role="status">{said}</p> : null;

  const facts = <>
    <NightSummary pub={openCrawl.meetingVenueName} when={nightWhen(crew.startsAt)} />
    <NightSeats going={going} left={left} />
  </>;

  return (
    <>
      {reviewing ? (
        <NightScreen
          back={{ href: crewPath(crew.crewId), label: quiz ? "Your team" : "Your group" }}
          status={{ icon: UserRoundCheck, label: "Host view" }}
          art={<SparePlacesArt quiz={quiz} />}
          titleRef={titleRef}
          title={waiting || status !== "ready" ? (status === "ready" ? requestsTitle(waiting) : "Requests")
            : closed ? "Requests closed" : left === 0 ? `${quiz ? "Team" : "Group"} full` : requestsTitle(0)}
          actions={<>
            {answer}
            {left > 0 ? <NightNote icon={Armchair}>{openCrawlPlacesLine(left)}</NightNote> : null}
            {toggle}
          </>}
        >
          {facts}
          {status === "error" ? (
            <div role="alert"><p>Couldn’t load your requests.</p><button type="button" className="nightAction" onClick={onRetry}>Try again</button></div>
          ) : status !== "ready" ? <p role="status">Checking for requests…</p>
            : waiting ? (
              <ul className="nightSheet__list nightScreen__rule" aria-label="Requests to join">
                {items.map((request) => {
                  const name = displayHandle(request.requesterHandle);
                  return (
                    <li key={request.requestId} className="nightScreen__applicant">
                      <NightFaces count={1} />
                      <Link<string> href={`/u/${encodeURIComponent(request.requesterHandle)}` as Route} prefetch={false}>{name}</Link>
                      <IconButton aria-label={`Decline ${name}`} disabled={busy} onClick={() => onDecide(request, "decline")}><X size={ICON_SIZE.control} aria-hidden="true" /></IconButton>
                      <Button shape="pill" aria-label={`Accept ${name}`} disabled={busy || left === 0} onClick={() => onDecide(request, "accept")}>Accept</Button>
                    </li>
                  );
                })}
              </ul>
            ) : closed || left === 0 ? <NightNote icon={CircleCheck} tone="panel">The listing is off Vibes.</NightNote>
              : <NightNote icon={Clock3} tone="panel">No requests waiting.</NightNote>}
          {requests.hasMore ? <p className="nightScreen__soft">More requests are waiting.</p> : null}
        </NightScreen>
      ) : (
        <NightScreen
          back={{ href: "/tonight", label: "Vibes" }}
          status={closed ? { icon: LockKeyhole, label: "Closed" } : left === 0 ? { icon: UsersRound, label: "Full" } : { icon: Globe2, label: "In Vibes" }}
          art={<SparePlacesArt quiz={quiz} />}
          titleRef={titleRef}
          title={closed ? "Places closed" : left === 0 ? `${quiz ? "Team" : "Group"} full` : openCrawlPlacesLine(left)}
          actions={<>
            {answer}
            <Button asChild size="large" shape="pill" data-primary-action="">
              <Link<string> href={`${crewPath(crew.crewId)}?requests=1`} prefetch={false}>
                <UsersRound size={ICON_SIZE.inline} aria-hidden="true" />{waiting ? `View ${waiting} ${waiting === 1 ? "request" : "requests"}` : "View requests"}
              </Link>
            </Button>
            {toggle}
          </>}
        >
          {facts}
          {closed || left === 0
            ? <NightNote icon={CircleCheck} tone="panel">This {team} is off Vibes. Your plan is still here.</NightNote>
            : <NightNote icon={Globe2} tone="panel">Your {quiz ? "quiz" : "night"} is in Vibes. You choose who joins.</NightNote>}
          {note ? (
            <NightFact icon={LockKeyhole} title={note.note ?? "Add a meeting note"} detail={note.note ? `Only your ${team} sees this` : "Tell people where to find you"}
              label={note.note ? `Change your meeting note. ${note.note}` : undefined} onClick={() => setSheet("note")} />
          ) : null}
        </NightScreen>
      )}

      {sheet === "close" ? (
        <NightSheet title="Close the listing?" onClose={() => setSheet(null)} actions={<>
          <Button size="large" shape="pill" disabled={busy} onClick={() => { setSheet(null); onTakeRequests(false); }}>Close listing</Button>
          <button type="button" className="nightAction" onClick={() => setSheet(null)}>Keep it open</button>
        </>}>
          <p>It’ll disappear from Vibes. Everyone who’s in keeps their place.</p>
        </NightSheet>
      ) : null}
      {sheet === "note" && note ? <MeetingNoteSheet note={note} team={team} onSave={onSaveNote} onClose={() => setSheet(null)} /> : null}
    </>
  );
}

function MeetingNoteSheet({ note, team, onSave, onClose }: {
  note: CrewMeetingNote; team: string; onSave: (note: string, revision: number) => Promise<void>; onClose: () => void;
}) {
  const [draft, setDraft] = useState(note.note ?? "");
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");

  async function save() {
    setSaving(true);
    setProblem("");
    try {
      await onSave(draft, note.revision);
      onClose();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Couldn’t save your note. Try again.");
      setSaving(false);
    }
  }

  return (
    <NightSheet title="Where will you be?" onClose={onClose} actions={
      <Button size="large" shape="pill" disabled={saving || draft.trim() === (note.note ?? "")} onClick={() => void save()}>{saving ? "Saving…" : "Save note"}</Button>
    }>
      <label className="nightSheet__field">
        Meeting note
        <textarea rows={2} maxLength={CREW_MEETING_NOTE_MAX} value={draft} disabled={saving} onChange={(event) => setDraft(event.target.value)} />
      </label>
      {problem ? <p role="alert">{problem}</p> : null}
      <NightNote icon={LockKeyhole}>Only people in your {team} see this. It never goes in Vibes.</NightNote>
    </NightSheet>
  );
}
