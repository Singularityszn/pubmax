"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useOwnedActivePlan } from "@/components/night/useOwnedActivePlan";
import { readProviderAccountRevision, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { liveLocationNightSnapshot, subscribeLiveLocationNight, type LiveLocationNight } from "@/lib/liveLocationNight";

/** `back`: this night is also the one Back to Night mode opens. */
export type MapNight = LiveLocationNight & { back: boolean };

// The night this map is for. Back, Friends and its dialog all read this one
// value. The first answer stays until the map closes, the account changes or
// the night ends, so another tab that opens another Plan cannot move it.
let held: { night: MapNight; owner: number; expiry: ReturnType<typeof setTimeout> } | null = null;
let readers = 0;
const listeners = new Set<() => void>();

function hold(next: { night: MapNight; owner: number } | null): void {
  if (held) clearTimeout(held.expiry);
  held = next && { ...next, expiry: setTimeout(() => hold(null), Date.parse(next.night.endsAt) - Date.now()) };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useMapNight(): MapNight | null {
  const { loading } = useAuth();
  const plan = useOwnedActivePlan();
  const pointer = useSyncExternalStore(subscribeLiveLocationNight, liveLocationNightSnapshot, () => "");
  const owner = useSyncExternalStore(subscribeProviderIdentityRevision, readProviderAccountRevision, () => 0);
  const current = useSyncExternalStore(subscribe, () => held, () => null);
  // "See friends on the map" names its own night.
  const [tapped] = useState(() => typeof window !== "undefined" && window.location.hash === "#crew");

  useEffect(() => {
    readers += 1;
    return () => { readers -= 1; if (!readers) hold(null); };
  }, []);
  useEffect(() => {
    if (loading || (!plan && !pointer)) return;
    let stop: (() => void) | undefined;
    let gone = false;
    const look = () => {
      if (gone || held?.owner === owner) return;
      import("@/components/map/findMapNight").then(({ watchMapNight }) => {
        if (!gone && held?.owner !== owner) stop = watchMapNight(plan, pointer, tapped, (night) => { if (held?.owner !== owner) hold({ night, owner }); });
      }, () => setTimeout(look, 5_000));
    };
    look();
    return () => { gone = true; stop?.(); };
  }, [loading, plan, pointer, tapped, owner]);

  return current?.owner === owner ? current.night : null;
}
