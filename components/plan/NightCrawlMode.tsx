"use client";

// Night-crawl mode (U7) — the mid-crawl "we're out, where next" surface. Option A
// (card-stack glance screen) as the skeleton, with Option B's giant arrive slab
// grafted in as the one dominant target.
//
// Entry: this mounts on the plan page. While THIS plan's night is on (its active
// window, per lib/activePlan), on a phone it becomes the default surface —
// a full-screen OLED-dark card stack over the plan page. Off-window, on desktop,
// on the share step (#share) or after the viewer taps "View full plan", it
// collapses to a small inline entry banner instead. No new route: the plan page shell hosts it.
//
// Actions: We-are-here / Skip post through the existing /api/plans/[id]/actions
// endpoint with a persistent idempotency key (lib/planMutationKey). The tap flips
// the stack optimistically (the done row marks, the cursor advances) and the
// outcome reconciles honestly - a confirmed write adopts the canonical plan;
// offline failures keep the advance only when the client outbox queued them.

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import dynamic from "next/dynamic";

import CrawlOfflineNote from "@/components/plan/CrawlOfflineNote";
import { useCrawlOfflinePack } from "@/components/plan/useCrawlOfflinePack";
import { useAuth } from "@/components/auth/AuthProvider";
import PlanNightPresentation, { MysteryStopTitle, PlanMysteryControls, PlanStopLink } from "@/components/plan/PlanNightPresentation";
import { NightGlance, NightWalkLink } from "@/components/plan/NightGlance";
import PlanNightClues from "@/components/plan/PlanNightClues";
import PlanLiveLocation from "@/components/plan/PlanLiveLocation";
import OutingSteps from "@/components/plan/OutingSteps";
import PlanTableBeacon from "@/components/plan/PlanTableBeacon";
import { readPlanMemberResult, useAccountScopedState } from "@/components/plan/usePlanMemberRead";
import { heldSessionAccount, planCopyOwner } from "@/lib/planCopyOwner";
import { planCopyMystery, savePlanCopyActions, type PlanCopy } from "@/lib/planDeviceCopy";
import { formatPlanStartLabel, planNightRefreshKey, planVisitedRevealPositions } from "@/lib/planPresentation";
import { NIGHT_MODE_COVERS_PRE_MS } from "@/lib/nightWindows";
import { safeLocalStorage } from "@/lib/safeStorage";
import { crewPresence, type CrewMemberDTO, type CrewPresenceChip } from "@/lib/crew";
import type { PlanState } from "@/lib/plan";
import { isPlanPreviewProjection, type PlanPrivacyPreviewDTO } from "@/lib/planPrivacy";
import {
  clampStopIndex,
  isPlanActiveNow,
  readActivePlan,
  readOwnedActivePlan,
  setActivePlanStopIndex,
  subscribeActivePlan,
} from "@/lib/activePlan";
import {
  NIGHT_MODE_HASH,
  newerPlan,
  advanceNightCrawl,
  classifyActionOutcome,
  isFinalStop,
  nightCrawlActionNote,
  NIGHT_CRAWL_ROUTE_CHANGED_NOTE,
  nightCrawlActionPayload,
  nightCrawlHandoffTarget,
  nightCrawlHero,
  nightCrawlIdempotencyScope,
  nightCrawlLostNote,
  nightCrawlNextStop,
  nightCrawlStack,
  reconcileNightCrawlAction,
  type NightCrawlActionType,
} from "@/lib/nightCrawl";
import { NIGHT_CRAWL_ENGAGE_EVENT, announceNightCrawlStopConfirmed } from "@/lib/nightCrawlEngage";
import {
  requestNightModeEndingFromPlan,
  requestNightModeEndingHandoff,
} from "@/lib/nightModeHandoff";
import { clearPersistentPlanMutationKey, persistentPlanMutationKey } from "@/lib/planMutationKey";
import {
  applyActivePlanFlushRollbacks,
  enqueueNightCrawlAction,
  flushPlanMutationOutbox,
  hasPendingPlanMutation,
  listPlanMutationOutbox,
  resultFromEntry,
  subscribePlanMutationOutbox,
  takeRefusedPlanMutations,
  type PlanMutationFlushResult,
} from "@/lib/planMutationOutbox";
import {
  parsePlanCapabilitySnapshot,
  planCapabilityEvent,
  readPlanCapabilitySnapshot,
  restorePlanCapability,
} from "@/lib/planSessionCapability";
import { stopChangeTarget } from "@/lib/nightStopChange";
import { planStopsAhead } from "@/lib/planStopsAhead";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { usePlanScheduledEnd } from "@/lib/usePlanScheduledEnd";
import "./nightCrawl.css";

const NightStopChange = dynamic(() => import("@/components/plan/NightStopChange"), { ssr: false });

const TFL_JOURNEY_PLANNER = "https://tfl.gov.uk/plan-a-journey/";

type NoteTone = "offline" | "rejected" | "forbidden" | "pending" | "guidance";

async function readLivePlan(planId: string): Promise<PlanState | null> {
  const answer = await readPlanMemberResult(planId, "refresh");
  const body = answer.state === "received" ? answer.body as Partial<PlanState> | null : null;
  return !isPlanPreviewProjection(body) && Array.isArray(body?.stops) ? body as PlanState : null;
}

function initial(name: string): string {
  return (name.trim()[0] ?? "?").toUpperCase();
}

export default function NightCrawlMode({ planId, initialState, savedStops = [], copy = null }: {
  planId: string;
  initialState: Omit<PlanState, "stops" | "crew">;
  /** The route as the page read it. This surface reads its own only once the night is on, and the offline pack cannot wait for that. */
  savedStops?: PlanState["stops"];
  /** Set when the night opens from this device's copy, with no live plan behind it. */
  copy?: PlanCopy | null;
}) {
  const { user, accountRevision } = useAuth();
  const accountId = copy ? copy.owner : user?.id ?? null;
  const ownerKey = `${accountId ?? "guest"}:${copy ? "copy" : accountRevision ?? 0}`;
  const collapseKey = `pubmax:night-crawl-collapsed:${planId}`;
  const emptyState = useMemo<PlanState>(() => ({ stops: [], crew: [], ...initialState }), [initialState]);
  const [memberPlan, setPlan] = useAccountScopedState<PlanState>();
  const takePlan = useCallback((read: PlanState) => setPlan((held) => newerPlan(held, read)), [setPlan]);
  const plan = memberPlan ?? emptyState;
  const [optimistic, setOptimistic] = useState<Record<number, NightCrawlActionType>>({});
  const [busy, setBusy] = useState<NightCrawlActionType | null>(null);
  const [note, setNote] = useState<{ text: string; tone: NoteTone } | { lost: NightCrawlActionType; mayRepeat: boolean; tone: "rejected" } | null>(null);
  /** The held taps that this screen shows, with the account that made each one. */
  const shown = useRef(new Map<string, { tap: PlanMutationFlushResult; by: string | null }>());
  const [isMobile, setIsMobile] = useState(false);
  const [activeNow, setActiveNow] = useState(false);
  const [open, setOpen] = useState(false);
  const [nearlyTime, setNearlyTime] = useState(false);
  const opener = useRef<HTMLElement | "entry" | null>(null);

  // Cursor: the user-advanced "which stop are we at" pointer for THIS plan.
  const cursor = useSyncExternalStore(
    subscribeActivePlan,
    () => {
      const ref = readOwnedActivePlan(accountId);
      return ref && ref.id === planId ? ref.stopIndex : 0;
    },
    () => 0,
  );

  // Member token (memory-only capability) — needed to post an arrive/skip.
  const capabilitySnapshot = useSyncExternalStore(
    (onChange) => {
      const event = planCapabilityEvent(planId);
      window.addEventListener(event, onChange);
      return () => window.removeEventListener(event, onChange);
    },
    () => readPlanCapabilitySnapshot(planId),
    () => "|0|",
  );
  const { token: memberToken, collaborationAuthorized, role } = parsePlanCapabilitySnapshot(capabilitySnapshot);
  const canUpdatePlan = copy ? copy.canCheckIn : Boolean(memberToken && collaborationAuthorized);

  useEffect(() => {
    if (!memberToken && !copy) void restorePlanCapability(planId).catch(() => undefined);
  }, [copy, memberToken, planId]);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 640px)");
    const sync = () => setIsMobile(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // Is this plan's night on right now? Recomputed on pointer changes and on a
  // slow tick so the surface retires when the window closes (edges are hours).
  useEffect(() => {
    const recompute = () => {
      const ref = readOwnedActivePlan(accountId);
      const now = Date.now();
      const active = Boolean(ref && ref.id === planId && isPlanActiveNow(ref, now));
      setActiveNow(active);
      setNearlyTime(Boolean(active && ref && now >= Date.parse(ref.startTime) - NIGHT_MODE_COVERS_PRE_MS));
    };
    recompute();
    const unsub = subscribeActivePlan(recompute);
    const timer = window.setInterval(recompute, 60_000);
    return () => {
      unsub();
      window.clearInterval(timer);
    };
  }, [accountId, planId]);

  // Default surface on mobile from an hour before the first pint, unless collapsed
  // this session. Earlier, people still read and change the plan. Desktop /
  // off-window falls to the inline entry banner. Lock lands
  // the host on #share before anyone is invited, so the invite leads there and
  // the night waits behind its entry until the host opens it.
  useEffect(() => {
    const sync = () => {
      let collapsed = false;
      try {
        collapsed = sessionStorage.getItem(collapseKey) === "1";
      } catch {
        collapsed = false;
      }
      const { hash } = window.location;
      const covers = !collapsed && hash !== "#share";
      setOpen((shown) => activeNow && (hash === NIGHT_MODE_HASH || (isMobile && nearlyTime && (shown || covers))));
    };
    sync();
  }, [activeNow, isMobile, nearlyTime, collapseKey]);

  // First "here" from PlanCrew (or other engage cues) opens Night Crawl.
  useEffect(() => {
    const onEngage = (event: Event) => {
      const detail = (event as CustomEvent<{ planId?: string }>).detail;
      if (detail?.planId && detail.planId !== planId) return;
      try {
        sessionStorage.removeItem(collapseKey);
      } catch {
        // ignore
      }
      const from = document.activeElement;
      opener.current = from instanceof HTMLElement && from !== document.body ? from : null;
      setOpen(true);
    };
    window.addEventListener(NIGHT_CRAWL_ENGAGE_EVENT, onEngage);
    return () => window.removeEventListener(NIGHT_CRAWL_ENGAGE_EVENT, onEngage);
  }, [planId, collapseKey]);

  const showSurface = activeNow && open;

  // The surface renders after the plan card in reading order, so a screen
  // reader would meet the nav and the card first, hidden behind it. Focus
  // moves into the surface once per open. On close it goes back to what
  // opened it, or to the plan card's title, unless it already moved elsewhere.
  const surfaceRef = useRef<HTMLElement>(null);
  const entryRef = useRef<HTMLButtonElement>(null);
  const wasShown = useRef(false);
  useEffect(() => {
    if (showSurface === wasShown.current) return;
    wasShown.current = showSurface;
    if (showSurface) {
      surfaceRef.current?.focus({ preventScroll: true });
      return;
    }
    const back = opener.current;
    opener.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const target = (back === "entry" ? entryRef.current : back?.isConnected ? back : null) ?? document.getElementById("plan-card-title") ?? entryRef.current;
    target?.focus({ preventScroll: true });
  }, [showSurface]);

  const engage = useCallback(() => {
    opener.current = "entry";
    try {
      sessionStorage.removeItem(collapseKey);
    } catch {
      // storage-restricted: the surface still opens for this render
    }
    setOpen(true);
  }, [collapseKey]);

  const collapse = useCallback(() => {
    try {
      const { hash, pathname, search } = window.location;
      if (hash === NIGHT_MODE_HASH) window.history.replaceState(window.history.state, "", pathname + search);
      sessionStorage.setItem(collapseKey, "1");
    } catch {
      // storage-restricted: it re-opens next mount, acceptable
    }
    setOpen(false);
  }, [collapseKey]);

  useDismissOnEscape(showSurface, collapse, surfaceRef);

  /** Show the route the server holds. */
  const readRouteAgain = useCallback(async () => {
    const live = await readLivePlan(planId);
    if (live) takePlan(live);
  }, [planId, takePlan]);

  // The host can change a stop while this phone is in a pocket.
  useEffect(() => {
    if (!showSurface || copy) return;
    const onVisible = () => { if (document.visibilityState === "visible") void readRouteAgain(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [copy, readRouteAgain, showSurface]);

  const handOffConfirmedStop = useCallback(
    (confirmedPlan: PlanState | undefined, stopPosition: number) => {
      announceNightCrawlStopConfirmed(planId);
      if (!confirmedPlan) return;
      const target = nightCrawlHandoffTarget({
        stops: confirmedPlan.stops,
        actions: confirmedPlan.actions,
        stopPosition,
        outcome: "confirmed",
      });
      if (target === "arrival_required") {
        setNote({
          text: "Check in at one stop first.",
          tone: "guidance",
        });
      } else if (target === "ending") {
        // Night Crawl owns Stop actions. The existing Tonight card owns ending
        // choice, completion, and recap, so open that owner after Stop 1..N.
        collapse();
        requestNightModeEndingHandoff(planId);
      }
    },
    [collapse, planId],
  );

  const applyFlushResult = useCallback(
    (result: PlanMutationFlushResult) => {
      if (result.planId !== planId) return;
      if (result.outcome === "confirmed") {
        if (result.plan) takePlan(result.plan);
        setOptimistic((previous) => {
          const next = { ...previous };
          delete next[result.stopPosition];
          return next;
        });
        setNote((current) => (current?.tone === "rejected" || current?.tone === "forbidden" ? current : null));
        handOffConfirmedStop(result.plan, result.stopPosition);
        return;
      }
      if (result.outcome === "offline") return;
      setOptimistic((previous) => {
        const next = { ...previous };
        delete next[result.stopPosition];
        return next;
      });
    },
    [handOffConfirmedStop, planId, takePlan],
  );

  // The app removed these taps. Another tab may have sent one, or its answer was
  // cut, so the server's own log decides before the screen says anything.
  const settleLost = useCallback(async (taps: readonly PlanMutationFlushResult[]) => {
    const live = await readLivePlan(planId);
    if (live) takePlan(live);
    const settled = taps.filter((tap) => !hasPendingPlanMutation(planId, tap.entryId)).map((tap) => {
      const sent = live?.actions?.some((action) => action.type === tap.type && action.stopPosition === tap.stopPosition);
      return sent ? { ...tap, outcome: "confirmed" as const } : tap;
    });
    applyActivePlanFlushRollbacks(settled);
    setOptimistic((previous) => {
      const next = { ...previous };
      for (const tap of settled) delete next[tap.stopPosition];
      return next;
    });
    const first = settled.find((tap) => tap.outcome === "lost");
    const mayRepeat = (readActivePlan()?.stopIndex ?? 0) <= (first?.previousCursor ?? 0);
    const waiting = hasPendingPlanMutation(planId);
    setNote((current) => first ? { lost: first.type, mayRepeat, tone: "rejected" } : current?.tone === "pending" && !waiting ? null : current);
  }, [planId, takePlan]);

  const followHeld = useCallback((results: readonly PlanMutationFlushResult[]) => {
    for (const result of results) if (result.outcome !== "offline") shown.current.delete(result.entryId);
    const here = planCopyOwner();
    const rows = listPlanMutationOutbox(planId);
    for (const row of rows) {
      if (row.status !== "pending" || shown.current.has(row.id)) continue;
      shown.current.set(row.id, { tap: resultFromEntry(row, "lost"), by: row.owner === undefined ? heldSessionAccount() : row.owner });
    }
    // While nobody can say who is here, the outbox shows no row of an account.
    if (here === undefined) return;
    const gone = [...shown.current].filter(([id]) => !rows.some((row) => row.id === id));
    if (gone.length === 0) return;
    for (const [id] of gone) shown.current.delete(id);
    const mine = gone.filter(([, { by }]) => by === null || here === null || by === here).map(([, { tap }]) => tap);
    if (mine.length > 0) return void settleLost(mine);
    // Another account is here. It reads nothing about them.
    setOptimistic({});
    setNote(null);
  }, [planId, settleLost]);

  // Restore pending hold marks after reload so the advanced cursor stays honest.
  // setState fires from an async callback, never the effect body, so
  // react-hooks/set-state-in-effect stays clean (same rule as AuthProvider).
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const pending = listPlanMutationOutbox(planId).filter((row) => row.status === "pending");
      if (pending.length === 0) return;
      const restored: Record<number, NightCrawlActionType> = {};
      for (const entry of pending) {
        restored[entry.body.stopPosition] = entry.body.type;
      }
      setOptimistic((previous) => ({ ...previous, ...restored }));
      setNote({
        text: "Saved on this phone. It sends when you have signal.",
        tone: "pending",
      });
    });
    return () => {
      active = false;
    };
  }, [planId]);

  // Replay held arrive/skip mutations when signal returns or the surface opens.
  useEffect(() => {
    const flush = () => {
      void flushPlanMutationOutbox({ planId }).then((results) => {
        applyActivePlanFlushRollbacks(results);
        for (const result of results) applyFlushResult(result);
        followHeld(results);
      });
    };
    flush();
    window.addEventListener("online", flush);
    const unsub = subscribePlanMutationOutbox(flush);
    return () => {
      window.removeEventListener("online", flush);
      unsub();
    };
  }, [planId, showSurface, applyFlushResult, followHeld]);

  // A refused replay waits in the outbox, wherever it ran, until this surface
  // is open to show it. Taking it clears it, so the note shows once.
  useEffect(() => {
    if (!showSurface) return;
    let active = true;
    const showRefused = () => {
      if (!active) return;
      const taken = takeRefusedPlanMutations(planId);
      for (const result of taken) shown.current.delete(result.entryId);
      const lost = taken.filter((result) => result.outcome === "lost");
      if (lost.length > 0) void settleLost(lost);
      const refused = taken.filter((result) => result.outcome !== "lost");
      const latest = refused.at(-1);
      if (!latest) return;
      setOptimistic((previous) => {
        const next = { ...previous };
        for (const result of refused) delete next[result.stopPosition];
        return next;
      });
      if (latest.routeChanged) void readRouteAgain();
      const tone = latest.outcome === "forbidden" ? "forbidden" : "rejected";
      setNote({
        text: latest.routeChanged ? NIGHT_CRAWL_ROUTE_CHANGED_NOTE : nightCrawlActionNote(latest.type, latest.venueName, tone),
        tone,
      });
    };
    void Promise.resolve().then(showRefused);
    const unsub = subscribePlanMutationOutbox(showRefused);
    return () => {
      active = false;
      unsub();
    };
  }, [planId, showSurface, settleLost, readRouteAgain]);

  // Refresh on capability changes even while the Crawl overlay is closed. A final
  // action may have confirmed through the site-wide outbox on another route;
  // its canonical action log must still reopen the existing ending owner.
  useEffect(() => {
    if (!activeNow || copy) return;
    let active = true;
    void readPlanMemberResult(planId)
      .then((result) => result.state === "received" ? result.body as PlanState | PlanPrivacyPreviewDTO : null)
      .then((body: PlanState | PlanPrivacyPreviewDTO | null) => {
        if (!active) return;
        if (isPlanPreviewProjection(body)) {
          setPlan(emptyState);
        } else if (body && "stops" in body && Array.isArray(body.stops)) {
          takePlan(body);
          requestNightModeEndingFromPlan(body);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [activeNow, copy, planId, capabilitySnapshot, emptyState, setPlan, takePlan]);

  // The plan page keeps the copy. A check-in confirmed here is newer than its read.
  useEffect(() => {
    const owner = copy || !memberPlan ? undefined : planCopyOwner();
    if (owner !== undefined && memberPlan) savePlanCopyActions(safeLocalStorage(), owner, memberPlan);
  }, [copy, memberPlan]);

  const copyMystery = useMemo(() => copy ? planCopyMystery(copy) : null, [copy]);
  const visitedPositions = planVisitedRevealPositions(plan);
  /** From the copy, a tap is done only once the server has it. */
  const waitsForSignal = (position: number) => Boolean(copy && optimistic[position] && !visitedPositions.includes(position));
  const stops = plan.stops;
  usePlanScheduledEnd(plan.plan.startTime);
  const closures = new Map(planStopsAhead(plan, stops).map((stop) => [stop.position, stop.closure]));
  const offlineNote = <CrawlOfflineNote gap={useCrawlOfflinePack((stops.length > 0 ? stops : savedStops).map((stop) => stop.venueId), planId)} />;
  const stack = useMemo(
    () => nightCrawlStack(stops, cursor, plan.actions, optimistic),
    [stops, cursor, plan.actions, optimistic],
  );
  const hero = nightCrawlHero(stops, cursor);
  const nextStop = nightCrawlNextStop(stops, cursor);
  const changeTarget = !copy && role === "host" && memberToken ? stopChangeTarget(plan, cursor) : null;
  const finalStop = isFinalStop(stops, cursor);
  const heroPosition = clampStopIndex(cursor, Math.max(stops.length, 1));
  const behind = stack[heroPosition - 1];
  const at = behind?.disposition === "arrived" && !waitsForSignal(behind.stop.position) && hero && !visitedPositions.includes(hero.position) ? behind.stop : null;
  const crewChips = plan.crew
    .map((member: CrewMemberDTO) => ({ member, chip: crewPresence(member.status).chip }))
    .filter((entry): entry is { member: CrewMemberDTO; chip: CrewPresenceChip } => entry.chip !== null)
    .slice(0, 5);

  // A check-in or skip rebuilds the current stop's card, so the pressed button
  // goes away. Once the action settles, focus moves to the same control on the
  // new card, or to View full plan when there is none. Never to body.
  const refocus = useRef<NightCrawlActionType | null>(null);
  useEffect(() => {
    const want = refocus.current;
    if (!want || busy) return;
    refocus.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    const surface = surfaceRef.current;
    const same = surface?.querySelector<HTMLButtonElement>(want === "arrived" ? ".nightCrawl__arrive" : ".nightCrawl__skip");
    (same && !same.disabled ? same : surface?.querySelector<HTMLElement>(".nightCrawl__exit"))?.focus({ preventScroll: true });
  }, [busy, heroPosition]);

  const runAction = async (type: NightCrawlActionType) => {
    if (busy || !hero || !canUpdatePlan) return;
    const stopPosition = hero.position;
    const heroName = hero.venueName;
    const previousCursor = cursor;
    setBusy(type);
    setNote(null);
    // Optimistic: the done row marks and the cursor advances on the same frame.
    const optimisticState = { ...optimistic, [stopPosition]: type };
    const optimisticCursor = advanceNightCrawl(cursor, stops.length);
    setOptimistic(optimisticState);
    setActivePlanStopIndex(optimisticCursor);

    const reconcile = (
      outcome: ReturnType<typeof classifyActionOutcome>,
      queued = false,
    ) => {
      const settled = reconcileNightCrawlAction({
        outcome,
        type,
        venueName: heroName,
        stopPosition,
        previousCursor,
        optimisticCursor,
        optimistic: optimisticState,
        queued,
      });
      setOptimistic(settled.optimistic);
      if (settled.cursor !== previousCursor || readActivePlan()?.stopIndex === optimisticCursor) {
        setActivePlanStopIndex(settled.cursor);
      }
      setNote(settled.note);
    };

    const capability = parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(planId));
    if (!copy && (!capability.token || !capability.collaborationAuthorized)) {
      reconcile("forbidden");
      setBusy(null);
      return;
    }
    refocus.current = type;

    const scope = nightCrawlIdempotencyScope(planId, type, stopPosition);
    const payload = nightCrawlActionPayload(type, hero, Number(plan.plan.routeRevision ?? 1));
    const key = await persistentPlanMutationKey(scope, payload);
    // Fingerprint aligns with the idempotency key scope: same tap, same key.
    const print = `${scope}:${JSON.stringify(payload)}`;

    // Persist intent before the network attempt so reload can replay.
    let queued = false;
    try {
      await enqueueNightCrawlAction({
        planId,
        type,
        stop: hero,
        expectedRouteRevision: Number(plan.plan.routeRevision ?? 1),
        idempotencyKey: key,
        fingerprint: print,
        previousCursor,
        optimisticCursor,
      });
      queued = true;
    } catch {
      queued = false;
    }

    const flushResults = await flushPlanMutationOutbox({ planId });
    const mine = flushResults.find((row) => row.entryId === scope);
    if (mine?.outcome === "confirmed") {
      clearPersistentPlanMutationKey(scope, key);
      if (mine.plan) takePlan(mine.plan);
      reconcile("confirmed");
      handOffConfirmedStop(mine.plan, stopPosition);
      setBusy(null);
      return;
    }
    if (mine?.outcome === "forbidden" || mine?.outcome === "rejected" || mine?.outcome === "conflict") {
      clearPersistentPlanMutationKey(scope, key);
      reconcile(mine.outcome === "conflict" ? "rejected" : mine.outcome);
      if (mine.routeChanged) {
        setNote({ text: NIGHT_CRAWL_ROUTE_CHANGED_NOTE, tone: "rejected" });
        void readRouteAgain();
      }
      setBusy(null);
      return;
    }

    // Offline or still pending in the outbox.
    const stillQueued = queued && hasPendingPlanMutation(planId, scope);
    reconcile("offline", stillQueued);
    setBusy(null);
  };

  const enterText = (
    <div className="nightCrawl__enterText">
      <p className="nightCrawl__enterKicker">Tonight</p>
      <p className="nightCrawl__enterLede">{canUpdatePlan
        ? "Check in at each stop."
        : "To check in, join from your host’s invite link."}</p>
    </div>
  );

  // While the plan card still waits on the night mark, an inert copy holds the
  // entry's box (plan.css shows it from the card's data-tonight), so the route
  // below does not jump when the entry lands.
  if (!activeNow) return <>
    <div className="nightCrawl__enter nightCrawl__enter--hold" inert aria-hidden="true" data-testid="night-entry-pending">
      {enterText}
      <span className="nightCrawl__enterBtn">Night mode</span>
    </div>
    {offlineNote}
    {copy ? null : <OutingSteps planId={planId} savedOnly />}
  </>;

  if (!showSurface) {
    return <>
      <div className="nightCrawl__enter" role="region" aria-label="Night mode">
        {enterText}
        <button ref={entryRef} type="button" className="nightCrawl__enterBtn" onClick={engage}>
          Night mode
        </button>
      </div>
      {offlineNote}
    </>;
  }

  const doneMeta: Record<"arrived" | "skipped" | "none", string> = {
    arrived: "Checked in",
    skipped: "Skipped",
    none: "Done",
  };

  return (
    <PlanNightPresentation planId={planId} memberToken={memberToken ?? ""} ownerKey={ownerKey} revision={Number(plan.plan.routeRevision ?? 1)} saved={copyMystery}>
    <section ref={surfaceRef} tabIndex={-1} className="nightCrawl" aria-label="Night mode" role="dialog" aria-modal="false">
      <div className="nightCrawl__head">
        <div className="nightCrawl__headText">
          <p className="nightCrawl__kicker">{plan.plan.title}</p>
          {copy ? <p className="nightCrawl__saved" role="status">Saved copy, {formatPlanStartLabel(new Date(copy.savedAt).toISOString())}</p> : null}
          <p className="nightCrawl__count">
            {stops.length > 0 ? `Stop ${heroPosition + 1} of ${stops.length}` : "No stops yet"}
          </p>
          {stops.length > 0 ? (
            <div className="nightCrawl__progress" aria-hidden="true">
              {stack.map((view) => (
                <span
                  key={`pip-${view.stop.venueId}-${view.index}`}
                  className="nightCrawl__pip"
                  data-state={view.slot === "done" ? waitsForSignal(view.stop.position) ? "todo" : "done" : view.slot === "current" ? "now" : "todo"}
                />
              ))}
            </div>
          ) : null}
        </div>
        <button type="button" className="nightCrawl__exit" onClick={collapse}>
          Full plan
        </button>
      </div>

      <div className="nightCrawl__stack">
        {stack.map((view) => {
          if (view.slot === "done") {
            const disposition = view.disposition ?? "none";
            const waiting = waitsForSignal(view.stop.position);
            const mark = waiting ? String(view.index + 1) : disposition === "arrived" ? "✓" : disposition === "skipped" ? "→" : String(view.index + 1);
            return (
              <div key={`done-${view.stop.venueId}`} className="nightCrawl__done" data-disposition={waiting ? "none" : disposition}>
                <span className="nightCrawl__mark" aria-hidden="true">{mark}</span>
                <div className="nightCrawl__doneBody">
                  <div className="nightCrawl__doneName"><PlanStopLink venueId={view.stop.venueId} name={view.stop.venueName} /></div>
                  <div className="nightCrawl__doneMeta">{waiting ? `${disposition === "arrived" ? "Check-in" : "Skip"} waits for signal` : doneMeta[disposition]}</div>
                </div>
                <span className="nightCrawl__idx">{String(view.index + 1).padStart(2, "0")}</span>
              </div>
            );
          }

          const closure = closures.get(view.stop.position);
          if (view.slot === "current") {
            return (
              <div key={`hero-${view.index}`} className="nightCrawl__hero">
                <NightGlance at={at} hero={hero} next={nextStop} heroPosition={heroPosition} stopCount={stops.length} visited={visitedPositions} homeHref={copy ? null : TFL_JOURNEY_PLANNER} />
                <p className="nightCrawl__eyebrow">{finalStop ? "Last stop" : "Next up"}{closure ? null : ""}</p>
                <h2 id="night-crawl-stop-name" className="nightCrawl__heroName"><MysteryStopTitle venueId={view.stop.venueId} name={view.stop.venueName} position={view.stop.position} alreadyVisited={visitedPositions.includes(view.stop.position)} /></h2>
                {closure ? <p className="nightCrawl__closed"><strong>{closure}.</strong> {copy ? "Skip it." : changeTarget?.stop.venueId === view.stop.venueId ? "Skip it or ask for another pub." : "Skip it or change the route in the full plan."}</p> : null}

                {crewChips.length > 0 ? (
                  <div className="nightCrawl__crew">
                    <p className="nightCrawl__crewLabel">Where everyone is</p>
                    <div className="nightCrawl__crewRow">
                      {crewChips.map(({ member, chip }) => (
                        <span key={member.id} className="nightCrawl__who" data-tone={chip.tone}>
                          <span className="nightCrawl__ava" aria-hidden="true">{initial(member.name)}</span>
                          {member.name} <span className="nightCrawl__whoState">{chip.label}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                {canUpdatePlan ? <div className="nightCrawl__actions">
                  <button
                    type="button"
                    className="nightCrawl__arrive"
                    aria-describedby="night-crawl-stop-name"
                    onClick={() => void runAction("arrived")}
                    disabled={busy !== null}
                  >
                    We are here
                    <small>{finalStop ? "check in the last stop" : `check in stop ${heroPosition + 1}`}</small>
                  </button>
                  <button
                    type="button"
                    className="nightCrawl__skip"
                    aria-describedby="night-crawl-stop-name"
                    onClick={() => void runAction("skipped")}
                    disabled={busy !== null}
                  >
                    Skip it
                    <small>{finalStop ? "finish the night" : "go to the next stop"}</small>
                  </button>
                </div> : <p className="nightCrawl__note" data-tone="guidance">
                  To check in or skip, join from your host&rsquo;s invite link.
                </p>}

                {note ? (
                  <p className="nightCrawl__note" data-tone={note.tone} role="status" aria-live="polite">
                    {"text" in note ? note.text : nightCrawlLostNote(note.lost, note.mayRepeat && canUpdatePlan)}
                  </p>
                ) : null}
                {copy ? null : <NightWalkLink hero={view.stop} stopCount={stops.length} />}
                {changeTarget ? <NightStopChange key={accountId ?? "guest"} planId={planId} plan={plan} target={changeTarget} memberToken={memberToken} busy={busy !== null} onPlan={takePlan} /> : null}
              </div>
            );
          }

          return (
            <div key={`up-${view.stop.venueId}`} className="nightCrawl__upcoming">
              <span className="nightCrawl__mark" aria-hidden="true">{view.index + 1}</span>
              <div className="nightCrawl__upcomingName"><MysteryStopTitle venueId={view.stop.venueId} name={view.stop.venueName} position={view.stop.position} alreadyVisited={visitedPositions.includes(view.stop.position)} />{closure ? <small className="nightCrawl__upcomingClosed">{closure}</small> : null}</div>
            </div>
          );
        })}

        {/* The current stop's actions come first: the table beacon and the
            clues sit below the route so they never push We are here and
            Skip it under the pinned Get me home on a short phone. */}
        {offlineNote}
        {copy ? null : <>
        <PlanTableBeacon planId={planId} memberToken={memberToken} ownerKey={ownerKey} refreshKey={planNightRefreshKey(plan)} />
        <PlanLiveLocation seat={{ planId, via: "plan", memberToken: memberToken ?? undefined }} ownerKey={ownerKey} />
        <OutingSteps planId={planId} />
        <details className="nightCrawl__extras">
          <summary>Clues and hidden stops</summary>
          <PlanMysteryControls />
          <PlanNightClues planId={planId} ownerKey={ownerKey} stops={stops} />
        </details>
        </>}
        {stops.length === 0 ? (
          <p className="nightCrawl__final">No stops yet. Add them in the full plan.</p>
        ) : null}
      </div>

      {copy ? null : <a className="nightCrawl__escape" href={TFL_JOURNEY_PLANNER} target="_blank" rel="noreferrer">
        <span aria-hidden="true">&#9166;</span> Get me home
        <small>TfL journey planner</small>
      </a>}
    </section>
    </PlanNightPresentation>
  );
}
