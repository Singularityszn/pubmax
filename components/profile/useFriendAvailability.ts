"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";

import { useAuth } from "@/components/auth/authContext";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { authedFetch, compositeActionSignal, signedInActionFetch } from "@/lib/authedFetch";
import type { CheckIn } from "@/lib/checkIn";
import { nextLondonMidnight } from "@/lib/dealSchedule";
import { AVAILABILITY_PATH, freeInvites, type AvailabilityBoard, type FriendInvite, type FriendInviteSource } from "@/lib/friendAvailability";
import { londonDayKey } from "@/lib/londonHour";
import { PRESENCE_TTL_MS } from "@/lib/nightWindows";
import { discardBody } from "@/lib/responseBody";
import { useSocialFriendsLaunch } from "@/lib/useSocialFriendsLaunch";
import { subscribeVisiblePolling } from "@/lib/visiblePolling";

type OutBoard = { status: "out"; today: string; mine?: CheckIn; friends: CheckIn[] };
export type FriendBoard = AvailabilityBoard | OutBoard;
type Kind = FriendInviteSource["kind"];

export function checkInEnds(row: { createdAt?: string; expiresAt?: string }) {
  const end = Date.parse(row.createdAt ?? "") + PRESENCE_TTL_MS;
  return row.expiresAt ? Math.min(Date.parse(row.expiresAt), end) : end;
}

export function invitationsFor(board: FriendBoard, day: string): FriendInvite[] {
  if (board.status === "ready") return freeInvites(board, day);
  if (board.today !== day) return [];
  return board.friends.filter(friend => friend.id).map(({ handle, id }) => ({ handle, source: { kind: "out", day, checkInId: id } }));
}

export async function readFriendAvailability(viewer: string, kind: Kind, signal: AbortSignal): Promise<FriendBoard | null> {
  const url = kind === "free" ? AVAILABILITY_PATH : `/api/check-ins?viewer=${encodeURIComponent(viewer)}`;
  const init = { signal, cache: "no-store" } as const;
  const response = kind === "out" ? await authedFetch(url, init, { requiresIdentity: true }) : await signedInActionFetch(url, init);
  if (!response) return null;
  if (!response.ok) {
    discardBody(response);
    if (response.status === 401 || response.status === 403) return null;
    throw new Error("Friends unavailable");
  }
  if (kind === "out") {
    const { checkIns } = await response.json() as { checkIns: CheckIn[] };
    const now = Date.now();
    const current = new Map<string, CheckIn>();
    for (const row of checkIns) {
      if (row.handle && !current.has(row.handle) && checkInEnds(row) > now) current.set(row.handle, row);
    }
    const mine = current.get(viewer);
    current.delete(viewer);
    return { status: "out", today: londonDayKey(now), mine, friends: [...current.values()] };
  }
  const value = await response.json() as AvailabilityBoard | { status: "off" };
  if (value.status !== "ready" || value.viewer !== viewer || value.today !== londonDayKey(Date.now())) return null;
  return value;
}

type Sheet = "share" | "plan";

export function useFriendSheet() {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (sheet || !opener.current) return;
    if (document.activeElement === document.body) opener.current.focus({ preventScroll: true });
    opener.current = null;
  }, [sheet]);
  const trigger = (name: Sheet, retry?: () => void) => ({
    "aria-haspopup": "dialog" as const,
    onClick(event: MouseEvent<HTMLButtonElement>) {
      // A tap in WebKit does not focus the button for the native dialog to return to.
      event.currentTarget.focus({ preventScroll: true });
      opener.current = event.currentTarget;
      if (retry) retry();
      else setSheet(name);
    },
  });
  return { sheet, trigger, close: () => setSheet(null) };
}

type Answer = { scope: object; board: FriendBoard | null; failed: boolean };

/** Never render an earlier account's answer, even in the render before the effect cleans up. */
export function useFriendAvailability(viewer: string | null, kind: Kind = "free") {
  const { user, handle, accountRevision, identityResolved } = useAuth();
  const enabled = useSocialFriendsLaunch() && identityResolved && user && handle === viewer;
  const owner = enabled ? user.id + ":" + accountRevision : null;
  return useCheckedFriends(viewer, kind, owner);
}

export function useOutTonight(viewer: string) {
  const { accountRevision } = useAuth();
  const enabled = useSocialFriendsLaunch() && viewer;
  return useCheckedFriends(viewer, "out", enabled ? viewer + ":" + accountRevision : null);
}

function useCheckedFriends(viewer: string | null, kind: Kind, owner: string | null) {
  const [attempt, setAttempt] = useState(0);
  const scope = useMemo(() => ({ owner, viewer, kind, attempt }), [owner, viewer, kind, attempt]);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const retry = () => setAttempt(n => n + 1);

  useEffect(() => {
    if (!owner || !viewer) return;
    const account = readProviderAccountSignal();
    let current: AbortController | null = null;
    let expires: ReturnType<typeof setTimeout>;
    const clear = () => {
      current?.abort();
      clearTimeout(expires);
      setAnswer(null);
    };
    const read = async () => {
      current?.abort();
      const controller = new AbortController();
      current = controller;
      try {
        const board = await readFriendAvailability(viewer, kind, compositeActionSignal([controller.signal, AbortSignal.timeout(8_000)]));
        if (controller.signal.aborted || account.aborted) return;
        if (!board) {
          stop();
          setAnswer({ scope, board: null, failed: false });
          return;
        }
        setAnswer({ scope, board, failed: false });
        const now = Date.now();
        const ends = board.status === "out" ? board.friends.map(checkInEnds) : [];
        if (board.status === "out" && board.mine) ends.push(checkInEnds(board.mine));
        clearTimeout(expires);
        expires = setTimeout(() => { clear(); void read(); }, Math.min(nextLondonMidnight(now), ...ends) - now);
      } catch {
        if (!controller.signal.aborted && !account.aborted) setAnswer({ scope, board: null, failed: true });
      }
    };
    const stop = subscribeVisiblePolling(() => void read(), 30_000, clear);
    account.addEventListener("abort", clear, { once: true });
    return () => {
      account.removeEventListener("abort", clear);
      stop();
    };
  }, [kind, owner, scope, viewer]);
  const current = answer?.scope === scope ? answer : null;
  return { board: current?.board ?? null, failed: current?.failed ?? false, checked: Boolean(current), retry, owner };
}
