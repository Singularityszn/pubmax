"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import type { Session } from "@supabase/supabase-js";
import { MAP_PIN_READY_CEILING_MS, MAP_PIN_REVEAL_EVENT } from "@/lib/mapPinRevealEvent";

type State = { last: number; away: number | null };
type Account = { id: string; token: string; state: State; retryAt: number; failures: number; inFlight: boolean; controller: AbortController | null };
const HALF_HOUR = 30 * 60 * 1000;
const day = (time: number) => new Date(time).toISOString().slice(0, 10);

export default function AccountActivity({ session }: { session: Session | null }) {
  const pathname = usePathname();
  const mapReady = useRef(false);
  const wake = useRef<() => void>(() => undefined);
  const account = useRef<Account | null>(null);
  useEffect(() => {
    mapReady.current = !(pathname ?? window.location.pathname ?? "/map").startsWith("/map");
    const reveal = () => { mapReady.current = true; wake.current(); };
    window.addEventListener(MAP_PIN_REVEAL_EVENT, reveal);
    const ceiling = mapReady.current ? null : window.setTimeout(reveal, MAP_PIN_READY_CEILING_MS);
    return () => {
      window.removeEventListener(MAP_PIN_REVEAL_EVENT, reveal);
      if (ceiling !== null) window.clearTimeout(ceiling);
    };
  }, [pathname]);

  useEffect(() => {
    if (!session?.user.id || session.user.is_anonymous || !session.access_token) return;
    const key = `pubmax-account-activity:${session.user.id}`;
    if (account.current?.id !== session.user.id) {
      let state: State = { last: 0, away: null };
      try {
        const saved = JSON.parse(sessionStorage.getItem(key) ?? "{}");
        const validTime = (value: unknown): value is number =>
          typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 8.64e15;
        if (saved && validTime(saved.last) && (saved.away === null || validTime(saved.away))) {
          state = { last: saved.last, away: saved.away };
        }
      } catch { /* storage is optional */ }
      account.current = { id: session.user.id, token: session.access_token, state, retryAt: 0, failures: 0, inFlight: false, controller: null };
    }
    const current = account.current;
    if (current.token !== session.access_token) { current.token = session.access_token; current.retryAt = 0; }
    let cancelIdle: (() => void) | null = null;
    let stopped = false;
    const save = () => { try { sessionStorage.setItem(key, JSON.stringify(current.state)); } catch { /* storage is optional */ } };
    const eligible = (now: number) => !current.state.last || day(now) !== day(current.state.last) ||
      (current.state.away !== null && now - current.state.away >= HALF_HOUR);
    const schedule = () => {
      if (stopped || document.visibilityState !== "visible" || cancelIdle || current.inFlight ||
          Date.now() < current.retryAt || !eligible(Date.now()) || !mapReady.current) return;
      let cancelled = false;
      const run = () => {
        cancelIdle = null;
        if (cancelled || stopped || document.visibilityState !== "visible" || current.inFlight || !eligible(Date.now())) return;
        current.inFlight = true;
        const sentAt = Date.now();
        const controller = new AbortController();
        current.controller = controller;
        void import("@/lib/authedFetch").then(({ authedActionFetch }) => authedActionFetch(
          "/api/identity/handle/current", { method: "POST", keepalive: true, referrerPolicy: "no-referrer", signal: controller.signal }, { requiresIdentity: true },
        )).then((response) => {
          if (response.status !== 204) throw new Error("Activity signal was not accepted");
          current.state.last = sentAt;
          if (document.visibilityState === "visible") current.state.away = null;
          current.failures = 0;
          current.retryAt = 0;
          save();
        }).catch(() => {
          current.failures += 1;
          current.retryAt = Date.now() + Math.min(60_000, 1_000 * 2 ** Math.min(current.failures - 1, 6));
        }).finally(() => { current.controller = null; current.inFlight = false; if (stopped && current === account.current && current.token !== session.access_token) { current.retryAt = 0; wake.current(); } });
      };
      if (typeof window.requestIdleCallback === "function") {
        const handle = window.requestIdleCallback(run, { timeout: 2_000 });
        cancelIdle = () => { cancelled = true; window.cancelIdleCallback?.(handle); };
      } else {
        const handle = window.setTimeout(run, 250);
        cancelIdle = () => { cancelled = true; window.clearTimeout(handle); };
      }
    };
    const visibility = () => {
      if (document.visibilityState !== "visible") {
        current.controller?.abort();
        if (current.state.away === null) { current.state.away = Date.now(); save(); }
      } else {
        schedule();
        if (current.state.away !== null && !eligible(Date.now())) { current.state.away = null; save(); }
      }
    };
    const pagehide = () => { current.state.away = Date.now(); save(); };
    wake.current = schedule;
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", pagehide);
    window.addEventListener("pointerdown", schedule, { passive: true });
    window.addEventListener("keydown", schedule);
    schedule();
    return () => {
      stopped = true;
      cancelIdle?.();
      wake.current = () => undefined;
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", pagehide);
      window.removeEventListener("pointerdown", schedule);
      window.removeEventListener("keydown", schedule);
    };
  }, [session, pathname]);
  return null;
}
