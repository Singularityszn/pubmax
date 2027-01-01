"use client";

import dynamic from "next/dynamic";
import { useLayoutEffect, useRef, type RefObject } from "react";

import { useAuth } from "@/components/auth/authContext";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { Button } from "@/components/ui/button";
import { freeDateLabel, freeMatches, type AvailabilityBoard } from "@/lib/friendAvailability";
import { displayHandle } from "@/lib/handleDisplay";
import { useFriendAvailability, useFriendSheet } from "@/components/profile/useFriendAvailability";

import "./friendAvailability.css";

const opening = () => <span role="status">Opening…</span>;
const ChoiceSheet = dynamic(() => import("./FriendChoiceSheet"), { loading: opening });
const PlanSheet = dynamic(() => import("./FriendPlanSheet"), { loading: opening });

/** Vibes shows a single action only when both people have shared the same day. */
export function FriendsFreeTonight() {
  const { handle } = useAuth();
  return handle ? <FriendAvailability viewerHandle={handle} matchesOnly /> : null;
}

export function FriendAvailability({ viewerHandle, matchesOnly = false }: { viewerHandle: string; matchesOnly?: boolean }) {
  const { board, owner, retry, failed, checked } = useFriendAvailability(viewerHandle);
  const action = useRef<HTMLButtonElement>(null);
  const restoreFor = useRef<string | null>(null);
  // Saving clears the private row until a fresh read. Its original opener no longer exists.
  useLayoutEffect(() => {
    if (!checked) return;
    if (owner && restoreFor.current === owner && document.activeElement === document.body) {
      action.current?.focus({ preventScroll: true });
    }
    restoreFor.current = null;
  }, [checked, owner]);
  function refresh() {
    restoreFor.current = owner;
    retry();
  }
  if (!owner) return null;
  if (failed && !matchesOnly) return (
    <div className="friendFree">
      <span>Couldn’t check who’s free.</span>
      <Button ref={action} variant="secondary" onClick={refresh}>Try again</Button>
    </div>
  );
  if (board?.status !== "ready" || (!board.friends.length && !board.mine)) return null;
  return <AvailabilityRow key={owner} board={board} matchesOnly={matchesOnly} refresh={refresh} action={action} />;
}

function AvailabilityRow({ board, matchesOnly, refresh, action }: {
  action: RefObject<HTMLButtonElement | null>;
  board: AvailabilityBoard; matchesOnly: boolean; refresh: () => void;
}) {
  const { sheet, trigger, close } = useFriendSheet();
  const match = freeMatches(board)[0];
  if (matchesOnly && !match) return null;
  const day = match?.day ?? board.friends.flatMap(friend => friend.free?.days ?? []).sort()[0];
  const shown = match?.friends ?? (day ? board.friends.filter(friend => friend.free?.days.includes(day)) : []);
  const first = shown[0];
  const when = day === board.today ? "tonight" : day ? freeDateLabel(day) : "";
  const heading = first ? (shown.length === 1 ? displayHandle(first.handle) + " is" : `${shown.length} friends are`) + " free " + when
    : board.mine ? "You’re free " + board.mine.days.map(freeDateLabel).join(", ") : "Who’s free?";
  return (
    <section className="friendFree" aria-label="Friends’ plans">
      <div className="friendFree__lead">
        {first ? <HandleAvatar handle={first.handle} avatarUrl={first.avatarUrl} size={40} className="friendFree__face" />
          : <span aria-hidden="true" className="friendFree__emoji">🗓️</span>}
        <strong>{heading}</strong>
      </div>
      <div className="friendFree__actions">
        {!matchesOnly && <Button ref={action} variant={match ? "ghost" : "secondary"} shape="pill" {...trigger("share")}>
          {board.mine ? "Edit availability" : "I’m free"}
        </Button>}
        {match && <Button ref={matchesOnly ? action : undefined} shape="pill" {...trigger("plan")}>Plan together</Button>}
      </div>
      {sheet === "share" && <ChoiceSheet key={board.mine?.revision ?? board.today} board={board} onClose={close} onSaved={refresh} />}
      {sheet === "plan" && match && <PlanSheet viewer={board.viewer} board={board} onClose={close} onStale={refresh} />}
    </section>
  );
}
