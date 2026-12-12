"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import { MAP_PIN_REVEAL_EVENT } from "@/lib/mapPinRevealEvent";

type State = { last: number; away: number | null };
const HALF_HOUR = 30 * 60 * 1000;
const day = (time: number) => new Date(time).toISOString().slice(0, 10);

export default function AccountActivity({ session }: { session: Session | null }) {
  const pathname = usePathname();
  const mapReady = useRef(false);
  const wake = useRef<() => void>(() => undefined);
  useEffect(() => {
    mapReady.current = false;
    const reveal = (event: Event) => {
      if ((event as CustomEvent<{ reason?: string }>).detail?.reason === "timeout") return;
      mapReady.current = true;
      wake.current();
    };
    window.addEventListener(MAP_PIN_REVEAL_EVENT, reveal);
    return () => window.removeEventListener(MAP_PIN_REVEAL_EVENT, reveal);
  }, [pathname]);

  useEffect(() => {
    if (!session?.user.id || session.user.is_anonymous || !session.access_token) return;
    const key = `pubmax-account-activity:${session.user.id}`;
    let state: State = { last: 0, away: null };
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? "{}");
      const validTime = (value: unknown): value is number =>
        typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 8.64e15;
      if (saved && validTime(saved.last) && (saved.away === null || validTime(saved.away))) {
        state = { last: saved.last, away: saved.away };
      }
    } catch { /* storage is optional */ }
    let idle: number | null = null;
    let stopped = false;
    const save = () => { try { sessionStorage.setItem(key, JSON.stringify(state)); } catch { /* storage is optional */ } };
    const eligible = (now: number) => !state.last || day(now) !== day(state.last) ||
      (state.away !== null && now - state.away >= HALF_HOUR);
    const schedule = () => {
      if (stopped || document.visibilityState !== "visible" || idle !== null || !eligible(Date.now()) || !window.requestIdleCallback) return;
      if (location.pathname.startsWith("/map") && !mapReady.current) return;
      const run = () => {
        idle = null;
        if (stopped || document.visibilityState !== "visible" || !eligible(Date.now())) return;
        state = { last: Date.now(), away: null };
        save();
        void fetch("/api/identity/handle/current", {
          method: "POST", headers: { authorization: `Bearer ${session.access_token}` }, keepalive: true, referrerPolicy: "no-referrer",
        }).catch(() => undefined);
      };
      idle = window.requestIdleCallback(run);
    };
    const visibility = () => {
      if (document.visibilityState !== "visible") {
        if (state.away === null) { state.away = Date.now(); save(); }
      } else {
        schedule();
        if (state.away !== null && !eligible(Date.now())) { state.away = null; save(); }
      }
    };
    const pagehide = () => { state.away = Date.now(); save(); };
    wake.current = schedule;
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", pagehide);
    window.addEventListener("pointerdown", schedule, { passive: true });
    window.addEventListener("keydown", schedule);
    schedule();
    return () => {
      stopped = true;
      if (idle !== null) {
        window.cancelIdleCallback(idle);
      }
      wake.current = () => undefined;
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", pagehide);
      window.removeEventListener("pointerdown", schedule);
      window.removeEventListener("keydown", schedule);
    };
  }, [session, pathname]);
  return null;
}
