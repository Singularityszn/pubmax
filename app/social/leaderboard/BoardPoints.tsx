"use client";

import { useEffect, useRef, useState } from "react";

import { useViewerHandle } from "@/components/auth/useViewerHandle";
import { usePassportRead } from "@/components/profile/PassportData";
import PointsAwardBurst from "@/components/ui/PointsAwardBurst";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { BOARD_EARN_RULES, type PointsBreakdown } from "@/lib/points";

import "./boardPoints.css";

function nf(value: number): string {
  return value.toLocaleString("en-GB");
}

function counted(count: number, one: string, many: string): string {
  return `${nf(count)} ${count === 1 ? one : many}`;
}

/** How far through this level the total is, from 0 to 1. */
function progressShare(points: PointsBreakdown): number {
  if (points.nextLevelAt === null) return 1;
  const span = points.nextLevelAt - points.levelFloor;
  return span > 0 ? Math.min(1, Math.max(0, (points.total - points.levelFloor) / span)) : 0;
}

function lineCount(points: PointsBreakdown, key: "priceLogged" | "been"): number {
  return points.lines.find((line) => line.key === key)?.count ?? 0;
}

/** Your points and level from your own records. The figures wait for the server's answer. */
function PointsCard({ read }: { read: ReturnType<typeof usePassportRead<PointsBreakdown>> }) {
  if (read.status === "unavailable") return <ReadUnavailable subject="your points" onRetry={read.retry} />;
  if (read.status === "refused") return null;
  const points = read.body;
  return (
    <section className="boardPoints" aria-labelledby="board-points-title" aria-busy={!points}>
      <h2 id="board-points-title" className="boardPointsKicker">Your points</h2>
      <p className="boardPointsRow">
        <span className="boardPointsTotal">{points ? nf(points.total) : " "}</span>
        {points ? <span className="boardPointsLevel">Level {points.level}</span> : null}
      </p>
      <div className="boardPointsTrack" aria-hidden="true">
        {points ? <span style={{ inlineSize: `${Math.round(progressShare(points) * 100)}%` }} /> : null}
      </div>
      <p className="boardPointsNext">
        {points ? (
          <>
            {points.nextLevelAt === null ? "Top level." : `${nf(points.nextLevelAt - points.total)} more to Level ${points.level + 1}.`}{" "}
            {counted(lineCount(points, "priceLogged"), "price", "prices")} · {counted(lineCount(points, "been"), "pub", "pubs")}
          </>
        ) : "Reading your points."}
      </p>
    </section>
  );
}

/** The head of the Board: your points, then what earns them. Social is only open to a handle, so the card waits for it. */
export default function BoardPoints() {
  const handle = useViewerHandle();
  const read = usePassportRead<PointsBreakdown>("points", handle ?? "");
  const previous = useRef<{ handle: string; total: number } | null>(null);
  const [award, setAward] = useState<{ points: number; key: number; handle: string } | null>(null);
  useEffect(() => {
    if (!handle || !read.body) return;
    const total = read.body.total;
    if (previous.current?.handle === handle && total > previous.current.total) {
      const gained = total - previous.current.total;
      setAward((last) => ({ points: gained, key: (last?.key ?? 0) + 1, handle }));
    }
    previous.current = { handle, total };
  }, [handle, read.body]);
  return (
    <div className="boardPointsHead">
      <PointsCard read={read} />
      <PointsAwardBurst points={award?.handle === handle ? award.points : 0} triggerKey={award?.key} />
      <ul className="boardEarn" aria-label="Ways to earn points">
        {BOARD_EARN_RULES.map((rule) => {
          const count = read.body?.lines.find((line) => line.key === rule.key)?.count;
          return (
            <li key={rule.key} data-earned={count && count > 0 ? "true" : undefined}>
              <b>+{rule.points}</b>
              <span>{rule.label}</span>
              {count && count > 0 ? <small>{nf(count)} earned</small> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** What points may buy one day. Pubs would pay, never the drinker. */
export function BoardSpendingNote() {
  return (
    <aside className="boardSpend" aria-label="Spending points">
      <p className="boardSpendTitle">
        <b>Spending points</b> <span className="boardSpendTag">Planned</span>
      </p>
      <p>Later, points may buy perks at partner pubs. Pubs would pay, never you.</p>
    </aside>
  );
}
