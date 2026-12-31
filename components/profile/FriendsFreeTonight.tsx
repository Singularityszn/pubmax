"use client";

import dynamic from "next/dynamic";
import { useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { Button } from "@/components/ui/button";
import { freeDateLabel, freeMatches, type AvailabilityBoard } from "@/lib/friendAvailability";
import { displayHandle } from "@/lib/handleDisplay";
import { useFriendAvailability } from "@/components/profile/useFriendAvailability";

import "./friendAvailability.css";

const ChoiceSheet = dynamic(() => import("./FriendChoiceSheet"));
const PlanSheet = dynamic(() => import("./FriendPlanSheet"));

/** Vibes shows a single action only when both people have shared the same day. */
export function FriendsFreeTonight() {
  const { handle } = useAuth();
  return handle ? <FriendAvailability viewerHandle={handle} matchesOnly /> : null;
}

export function FriendAvailability({ viewerHandle, matchesOnly = false }: { viewerHandle: string; matchesOnly?: boolean }) {
  const { board, owner, retry, failed } = useFriendAvailability(viewerHandle);
  if (!owner) return null;
  if (failed && !matchesOnly) return (
    <div className="friendFree">
      <span>Couldn’t check who’s free.</span>
      <Button variant="secondary" onClick={retry}>Try again</Button>
    </div>
  );
  if (board?.status !== "ready" || (!board.friends.length && !board.mine)) return null;
  return <AvailabilityRow key={owner} board={board} matchesOnly={matchesOnly} refresh={retry} />;
}

function AvailabilityRow({ board, matchesOnly, refresh }: {
  board: AvailabilityBoard; matchesOnly: boolean; refresh: () => void;
}) {
  const [sheet, setSheet] = useState<"share" | "plan" | null>(null);
  const match = freeMatches(board)[0];
  if (matchesOnly && !match) return null;
  const free = board.friends.filter(friend => friend.free).sort((a, b) => a.free!.days[0]!.localeCompare(b.free!.days[0]!));
  const shown = match?.friends ?? free;
  const first = shown[0];
  const day = match?.day ?? first?.free?.days[0];
  const when = day === board.today ? "tonight" : day ? freeDateLabel(day) : "";
  const heading = first ? (shown.length === 1 ? displayHandle(first.handle) + " is" : `${shown.length} friends are`) + " free " + when
    : board.mine ? "You’re free " + board.mine.days.map(freeDateLabel).join(", ") : "Who’s free?";
  const close = () => setSheet(null);
  return (
    <section className="friendFree" aria-label="Friends’ plans">
      <div className="friendFree__lead">
        {first ? <HandleAvatar handle={first.handle} avatarUrl={first.avatarUrl} size={40} className="friendFree__face" />
          : <span aria-hidden="true" className="friendFree__emoji">🗓️</span>}
        <strong>{heading}</strong>
      </div>
      <div className="friendFree__actions">
        {!matchesOnly && <Button variant={match ? "ghost" : "secondary"} shape="pill" onClick={() => setSheet("share")}>
          {board.mine ? "Edit availability" : "I’m free"}
        </Button>}
        {match && <Button shape="pill" onClick={() => setSheet("plan")}>Plan together</Button>}
      </div>
      {sheet === "share" && <ChoiceSheet key={board.mine?.revision ?? board.today} board={board} onClose={close} onSaved={refresh} />}
      {sheet === "plan" && match && <PlanSheet viewer={board.viewer} board={board} onClose={close} onStale={refresh} />}
    </section>
  );
}
