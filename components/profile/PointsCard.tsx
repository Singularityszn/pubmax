"use client";

// The owner's points and level on their own profile. The server counts the
// records (lib/points.server.ts) and lets the owner alone read them; this card
// prints what came back and nothing else. It stays hidden until an answer
// arrives.

import Link from "next/link";

import Kicker from "@/components/ui/kicker";
import { MATES_BOARD_COPY } from "@/lib/matesBoard";
import { POINTS_COPY, PROFILE_LINE_KEYS, type PointsBreakdown } from "@/lib/points";

import ReadUnavailable from "@/components/ui/read-unavailable";

import type { OwnerPointsRead } from "./PassportData";

import "./pointsCard.css";

const DISTRICTS_SHOWN = 8;
const PROFILE_KEYS: ReadonlySet<string> = new Set(PROFILE_LINE_KEYS);

type PointsLine = PointsBreakdown["lines"][number];

function nf(value: number): string {
  return value.toLocaleString("en-GB");
}

/** How far through this level the total is, from 0 to 1. */
function progressShare(points: PointsBreakdown): number {
  if (points.nextLevelAt === null) return 1;
  const span = points.nextLevelAt - points.levelFloor;
  return span > 0 ? Math.min(1, Math.max(0, (points.total - points.levelFloor) / span)) : 0;
}

function LineRow({ line }: { line: PointsLine }) {
  return (
    <li className="pointsLine">
      <span className="pointsLineLabel">{POINTS_COPY.lines[line.key]}</span>
      <span className="pointsLineCount">
        <span className="pointsFigure">{nf(line.count)}</span>
        {line.each === null ? null : ` × ${line.each}`}
      </span>
      <span className="pointsLinePoints pointsFigure">{nf(line.points)}</span>
    </li>
  );
}

export default function PointsCard({ read }: { read: OwnerPointsRead }) {
  if (read.status === "unavailable") return <ReadUnavailable subject="your points" onRetry={read.retry} />;
  const points = read.body;
  if (!points) return null;

  const share = progressShare(points);
  const districts = points.districts.slice(0, DISTRICTS_SHOWN);
  const moreDistricts = points.districts.length - districts.length;
  const activity = points.lines.filter((line) => !PROFILE_KEYS.has(line.key) && line.count > 0);
  const profile = points.lines.filter((line) => PROFILE_KEYS.has(line.key));
  const profileDone = profile.filter((line) => line.count > 0).length;
  const profilePoints = profile.reduce((sum, line) => sum + line.points, 0);

  return (
    <section className="pointsCard" aria-labelledby="points-level">
      <Kicker>{POINTS_COPY.kicker}</Kicker>
      <h2 id="points-level" className="pointsLevel">
        {`Level ${points.level}`}
      </h2>
      <p className="pointsTotal">
        <span className="pointsFigure">{nf(points.total)}</span> {points.total === 1 ? "point" : "points"}
      </p>
      {points.nextLevelAt !== null ? (
        <>
          <div className="pointsTrack" aria-hidden="true">
            <span className="pointsTrackFill" style={{ inlineSize: `${Math.round(share * 100)}%` }} />
          </div>
          <p className="pointsNext">
            <span className="pointsFigure">{nf(points.nextLevelAt - points.total)}</span>
            {` more to Level ${points.level + 1}.`}
          </p>
        </>
      ) : (
        <p className="pointsNext">The top level. Nothing left to climb.</p>
      )}
      <Link prefetch={false} href="/social/leaderboard" className="pointsBoardLink">
        {MATES_BOARD_COPY.door}
      </Link>

      <ul className="pointsLines">
        {activity.map((line) => (
          <LineRow key={line.key} line={line} />
        ))}
        <li className="pointsProfile">
          <details>
            <summary className="pointsLine">
              <span className="pointsLineLabel">{POINTS_COPY.profile}</span>
              <span className="pointsLineCount">
                <span className="pointsFigure">{nf(profileDone)}</span>
                {` of ${nf(profile.length)}`}
              </span>
              <span className="pointsLinePoints pointsFigure">{nf(profilePoints)}</span>
            </summary>
            <ul className="pointsLines pointsProfileLines">
              {profile.map((line) => (
                <LineRow key={line.key} line={line} />
              ))}
            </ul>
          </details>
        </li>
      </ul>

      {districts.length ? (
        <p className="pointsDistricts">
          {"Finished: "}
          <span className="pointsFigure">{districts.join(", ")}</span>
          {moreDistricts > 0 ? ` and ${moreDistricts} more` : null}
        </p>
      ) : null}

      {points.status === "degraded" ? (
        <p className="pointsNote" role="status">
          {POINTS_COPY.degraded}
        </p>
      ) : null}

      <details className="pointsHow">
        <summary>{POINTS_COPY.howTitle}</summary>
        <ul>
          {POINTS_COPY.how.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
        <p>{POINTS_COPY.fence}</p>
      </details>
    </section>
  );
}
