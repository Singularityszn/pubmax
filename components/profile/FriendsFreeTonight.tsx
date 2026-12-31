"use client";

import dynamic from "next/dynamic";
import { useLayoutEffect, useRef, type RefObject } from "react";

import { useAuth } from "@/components/auth/authContext";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { Button } from "@/components/ui/button";
import { freeDateLabel, freeMatches, type AvailabilityBoard } from "@/lib/friendAvailability";
import { commonStart, groupAvailability, type OutingGroup } from "@/lib/groupNightView";
import type { SharedStart } from "@/lib/friendPlanHandoff";
import { displayHandle } from "@/lib/handleDisplay";
import { useFriendAvailability, useFriendSheet } from "@/components/profile/useFriendAvailability";

import "./friendAvailability.css";

const opening = () => <span role="status">Opening…</span>;
const ChoiceSheet = dynamic(() => import("./FriendChoiceSheet"), { loading: opening });
const PlanSheet = dynamic(() => import("./FriendPlanSheet"), { loading: opening });

type Chat = { group: OutingGroup; pubs: readonly (SharedStart & { people: ReadonlySet<string> })[] };

/** Vibes shows a single action only when both people have shared the same day. */
export function FriendsFreeTonight({ chat }: { chat?: Chat }) {
  const { handle } = useAuth();
  return handle ? <FriendAvailability viewerHandle={handle} matchesOnly chat={chat} /> : null;
}

export function FriendAvailability({ viewerHandle, matchesOnly = false, chat }: { viewerHandle: string; matchesOnly?: boolean; chat?: Chat }) {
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
  const visible = chat ? groupAvailability(board, chat.group) : board;
  return visible && <AvailabilityRow key={owner} board={visible} matchesOnly={matchesOnly} refresh={refresh} action={action} pubs={chat?.pubs} />;
}

function AvailabilityRow({ board, matchesOnly, refresh, pubs, action }: {
  pubs?: Chat["pubs"];
  action: RefObject<HTMLButtonElement | null>;
  board: AvailabilityBoard; matchesOnly: boolean; refresh: () => void;
}) {
  const { sheet, trigger, close } = useFriendSheet();
  const match = freeMatches(board)[0];
  if (matchesOnly && !match) return null;
  const day = match?.day ?? board.friends.flatMap(friend => friend.free?.days ?? []).sort()[0];
  const shown = match?.friends ?? (day ? board.friends.filter(friend => friend.free?.days.includes(day)) : []);
  const first = shown[0];
  const start = match && pubs ? commonStart(board.viewer, match.friends, pubs) : undefined;
  const when = day === board.today ? "tonight" : day ? freeDateLabel(day) : "";
  const heading = first ? (shown.length === 1 ? displayHandle(first.handle) + " is" : `${shown.length} friends are`) + " free " + when
    : board.mine ? "You’re free " + board.mine.days.map(freeDateLabel).join(", ") : "Who’s free?";
  return (
    <section className="friendFree" aria-label="Friends’ plans">
      <div className="friendFree__lead">
        {first ? <HandleAvatar handle={first.handle} avatarUrl={first.avatarUrl} size={40} className="friendFree__face" />
          : <span aria-hidden="true" className="friendFree__emoji">🗓️</span>}
        <span>
          <strong>{heading}</strong>
          {start && <span className="friendFree__hint">
            {shown.length === 1 ? "You both" : `All ${shown.length + 1} of you`} shared {start.name}
          </span>}
        </span>
      </div>
      <div className="friendFree__actions">
        {!matchesOnly && <Button ref={action} variant={match ? "ghost" : "secondary"} shape="pill" {...trigger("share")}>
          {board.mine ? "Edit availability" : "I’m free"}
        </Button>}
        {match && <Button ref={matchesOnly ? action : undefined} shape="pill" {...trigger("plan")}>Plan together</Button>}
      </div>
      {sheet === "share" && <ChoiceSheet key={board.mine?.revision ?? board.today} board={board} onClose={close} onSaved={refresh} />}
      {sheet === "plan" && match && <PlanSheet pubs={pubs} initialPub={start?.id} viewer={board.viewer} board={board} onClose={close} onStale={refresh} />}
    </section>
  );
}
