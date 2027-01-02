"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { authedActionFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import { parseCrewListPage } from "@/lib/socialCrewsUi";
import type { CrewInvitationInboxItem } from "@/lib/socialCrew";
import type { VibesNight } from "@/lib/vibes";

export async function vibesRead(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await authedActionFetch(url, { signal, cache: "no-store" }, { requiresIdentity: true });
  if (!response.ok) {
    discardBody(response);
    throw new Error("Could not read your nights");
  }
  return response.json();
}

async function crewNight(crewId: string, signal: AbortSignal, past: boolean, now: number, invitation?: CrewInvitationInboxItem): Promise<VibesNight | null> {
  const suffix = invitation ? `?invitation=${encodeURIComponent(invitation.invitationId)}` : "";
  const [body, { readCrewNight }] = await Promise.all([
    vibesRead(`/api/social/crews/${crewId}${suffix}`, signal),
    import("./readCrewNight"),
  ]);
  return readCrewNight(body, crewId, past, now, invitation);
}

async function crewNights(handle: string, signal: AbortSignal, past: boolean, now: number): Promise<VibesNight[]> {
  const list: string[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: "50", ...(cursor ? { cursor } : {}) });
    const page = parseCrewListPage(await vibesRead(`/api/social/crews?${query}`, signal));
    if (!page) throw new Error("Could not read your crews");
    list.push(...page.items.map((item) => item.crewId));
    if (page.nextCursor === cursor && cursor !== null) throw new Error("Could not read more crews");
    cursor = page.nextCursor;
  } while (cursor && !signal.aborted);
  const inbox = await vibesRead(`/api/notifications?handle=${encodeURIComponent(handle)}&mapFixes=0`, signal) as {
    crewInvitations?: CrewInvitationInboxItem[];
  };
  const invitations = inbox.crewInvitations ?? [];
  const rows = await Promise.all([
    ...list.map((id) => crewNight(id, signal, past, now)),
    ...invitations.filter((invite) => !list.includes(invite.crewId)).map((invite) => crewNight(invite.crewId, signal, past, now, invite)),
  ]);
  return rows.filter((row): row is VibesNight => row !== null);
}

type NightsPage = { attempt: number; nights: VibesNight[] };
type NightsRead = { key: string; attempt: number; plans: NightsPage | null; groups: NightsPage | null };

export function useVibesNights(userId: string | null, handle: string | null, past: boolean, now: number) {
  const [read, setRead] = useState<NightsRead | null>(null);
  const [attempt, setAttempt] = useState(0);
  const sequence = useRef(0);
  // Refresh the same nights in place. A different account or time period starts empty.
  const key = JSON.stringify([userId, handle, past]);
  if (read && read.key !== key) setRead(null);
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    void Promise.allSettled([
      vibesRead(`/api/vibes/nights?period=${past ? "past" : "upcoming"}`, controller.signal),
      handle ? crewNights(handle, controller.signal, past, now) : Promise.resolve([]),
    ]).then(([classic, crews]) => {
      if (controller.signal.aborted) return;
      const body = classic.status === "fulfilled" ? classic.value as { nights?: VibesNight[] } : null;
      setRead((last) => {
        const previous = last?.key === key ? last : null;
        return {
          key, attempt,
          plans: Array.isArray(body?.nights) ? { attempt, nights: body.nights } : previous?.plans ?? null,
          groups: crews.status === "fulfilled" ? { attempt, nights: crews.value } : previous?.groups ?? null,
        };
      });
    });
    return () => controller.abort();
  }, [userId, handle, past, now, key, attempt]);
  // A friend can check in, or the host can change a stop, while this phone is in a pocket.
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") setAttempt(++sequence.current); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  const current = userId && read?.key === key ? read : null;
  const nights = useMemo(() => {
    const byId = new Map(current?.plans?.nights.map((night) => [night.id, night]));
    for (const night of current?.groups?.nights ?? []) byId.set(night.id, night);
    return [...byId.values()].sort((a, b) => (past ? -1 : 1) * (Date.parse(a.startsAt) - Date.parse(b.startsAt)));
  }, [current, past]);
  return {
    nights,
    status: !userId ? "signed-out" : !current ? "loading" : current.plans?.attempt === current.attempt ? "ready" : "error",
    crewError: Boolean(current && current.groups?.attempt !== current.attempt),
    refreshing: Boolean(current && current.attempt !== attempt),
    completed: current?.attempt ?? 0,
    lastSuccess: (night: VibesNight) => (night.crewId ? current?.groups : current?.plans)?.attempt ?? 0,
    retry: () => {
      const next = ++sequence.current;
      setAttempt(next);
      return next;
    },
  };
}
