"use client";

import { Beer, Play } from "lucide-react";
import type { Ref } from "react";

import MapDoorLink from "@/components/nav/MapDoorLink";
import YearRing from "@/components/year/YearRing";
import type { YearRead } from "@/components/year/useYearRecords";
import { MONTHS } from "@/lib/palYear";
import { yearChapters } from "@/lib/yearJourney";

import "./yearStory.css";

/** The door to the story: the ring to spin, and one button to relive the year. */
export default function YearIntro({ read, titleId, titleRef, playRef, onPlay }: {
  read: YearRead;
  titleId: string;
  titleRef: Ref<HTMLHeadingElement>;
  playRef: Ref<HTMLButtonElement>;
  onPlay: () => void;
}) {
  const { journey, reading, missing } = read;
  const finished = journey.through === 12;
  const empty = !reading && yearChapters(journey).length === 0;
  const span = journey.through === 1 ? "January" : `January to ${MONTHS[journey.through - 1]}`;
  return (
    <div className="yearStage yearIntro">
      <div className="yearIntroHero">
        <span className="yearMark" aria-hidden="true"><Beer size={26} /></span>
        <h2 id={titleId} ref={titleRef} tabIndex={-1}>Your year, <span>{finished ? "in pints" : "so far"}<i>.</i></span></h2>
        <p>{missing ? "Part of your year didn't load. Try again below." : empty
          ? "Nothing in it yet. Log a visit or a pint price and your year starts here."
          : "Your pubs, your days out and the drinks you logged."}</p>
      </div>
      <div className="yearIntroRing"><YearRing scene="intro" journey={journey} names={read.names} photos={read.photos} /></div>
      <p className="yearHint" aria-hidden="true">Drag to spin {empty ? "round London" : "through your year"}</p>
      <div className="yearIntroFoot">
        {empty
          ? <MapDoorLink className="yearGo">Find your first pub</MapDoorLink>
          : (
            <button ref={playRef} type="button" className="yearGo" onClick={onPlay} disabled={reading}>
              {reading ? "Reading your year…" : <><Play size={16} fill="currentColor" aria-hidden="true" />Relive my year</>}
            </button>
          )}
        <small>Free forever · {span} {journey.year}</small>
      </div>
    </div>
  );
}
