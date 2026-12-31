"use client";

import { useEffect, useSyncExternalStore, type RefObject } from "react";
import SampleSkeleton from "@/components/ui/sample-skeleton";
import type { VibesNight } from "@/lib/vibes";
import VibesNightRow from "./VibesNightRow";

const KEY = "pubmax:vibes-nights-wait";
const SAMPLE_NOW = Date.parse("2000-01-01T12:00:00Z");
const SAMPLE_NIGHT: VibesNight = {
  id: "loading", title: "A night with your friends", startsAt: "2000-01-01T19:00:00Z", status: "going", host: "Your group",
  venueId: null, venueName: "The pub", coverUrl: null, inviteToken: null, mates: [],
};
const NO_MATES = new Set<string>();

type Waits = Record<string, { count?: unknown; height?: unknown }>;

function stored(): string | null {
  try { return window.localStorage.getItem(KEY); } catch { return null; }
}

function parse(raw: string | null): Waits {
  try {
    const parsed: unknown = JSON.parse(raw ?? "{}");
    return parsed && typeof parsed === "object" ? parsed as Waits : {};
  } catch { return {}; }
}

function store(waits: Waits | null) {
  try {
    if (waits) window.localStorage.setItem(KEY, JSON.stringify(waits));
    else window.localStorage.removeItem(KEY);
  } catch { /* Blocked storage leaves the wait at the empty line. */ }
}

const subscribe = () => () => {};

export function useNightsWait(view: string, status: string, shown: number, list: RefObject<HTMLUListElement | null>) {
  const snapshot = useSyncExternalStore(subscribe, stored, () => undefined);
  const wait = parse(snapshot ?? null)[view];
  useEffect(() => {
    if (status === "signed-out") store(null);
    if (status !== "ready") return;
    const remember = () => store({ ...parse(stored()), [view]: { count: shown, height: list.current?.getBoundingClientRect().height ?? 0 } });
    remember();
    if (!list.current) return;
    const observer = new ResizeObserver(remember);
    observer.observe(list.current);
    return () => observer.disconnect();
  }, [view, status, shown, list]);
  const count = typeof wait?.count === "number" && Number.isInteger(wait.count) && wait.count > 0 ? wait.count : 0;
  return { count, initial: snapshot === undefined, height: count && typeof wait?.height === "number" ? wait.height : 0 };
}

export default function VibesNightsWait({ count, height, emptyLine, past }: { past: boolean; count: number; height: number; emptyLine: string }) {
  return <SampleSkeleton label="Loading your nights">
    {count ? <ul className="vibesNightsList" style={height ? { height, overflow: "hidden" } : undefined}>{Array.from({ length: count }, (_, index) => <VibesNightRow key={index} featured={!past && index === 0} past={past} night={SAMPLE_NIGHT} now={SAMPLE_NOW} mates={NO_MATES} completed={0} onChange={() => 0} />)}</ul>
      : <p className="vibesEmpty">{emptyLine}</p>}
  </SampleSkeleton>;
}
