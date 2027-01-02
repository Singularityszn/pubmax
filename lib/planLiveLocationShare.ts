// The phone half of live location: one watch for the whole app, so sharing
// keeps going when the person moves from their Plan to the map. The browser is
// asked for location only inside startLiveLocationShare, which runs on the
// person's own tap. Nothing here keeps a history: each fix replaces the last.

import { authedFetch, compositeActionSignal } from "@/lib/authedFetch";
import { providerOwnsSession, readProviderAccountSignal, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { DAY_MS } from "@/lib/dayMs";
import { deviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { haversineKm } from "@/lib/haversine";
import { renewLocationWatches, watchCurrentPosition } from "@/lib/mapLocationExposure";
import { LEFT_LIVE_KEY, onLiveLocationDeparture } from "@/lib/liveLocationDeparture";
import { forgetLiveLocationNight } from "@/lib/liveLocationNight";
import { amendLiveShareMark, dropLiveShareMark, keepLiveShareMark, readLiveShareMark, readLiveShareMarks, subscribeLiveShareMarks, type LiveShareMark } from "@/lib/liveShareMark";
import { LIVE_LOCATION_HEARTBEAT_MS, LIVE_LOCATION_SEND_MS, parsePlanLiveLocationView, type PlanLiveLocationFix, type PlanLiveLocationView } from "@/lib/planLiveLocation";
import { fetchPlanSeat, PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";
import { safeLocalStorage, safeStorageGet } from "@/lib/safeStorage";

export type LiveLocationSeat = { planId: string; via: "plan" | "crew"; memberToken?: string };
/** asking: waiting on the browser. no-signal: the last fix stays up for the crew. */
/** unstored: the device refused to note the share, so none began. */
/** left-live: the account left before its Stop went through, so the spot may still show. */
export type LiveShareStatus = "off" | "paused" | "busy" | "stopping" | "asking" | "on" | "no-signal" | "denied" | "unsupported" | "ended" | "failed" | "unstored" | "left-live";
export type LiveShareSnapshot = { planId: string | null; status: LiveShareStatus; stopUnconfirmed: boolean };

type RequestOptions = { departing?: boolean; onStep?: () => void };
type Request = (seat: LiveLocationSeat, method: "GET" | "PUT" | "DELETE", body?: PlanLiveLocationFix & { startAt?: number }, signal?: AbortSignal, options?: RequestOptions) => Promise<Response>;
type Deps = { geolocation?: Geolocation | null; request?: Request; now?: () => number; endsAt?: string | null; title?: string };
type Expiry = { endsAt: number | null; expiry: ReturnType<typeof setTimeout> | null };

const PERMISSION_DENIED = 1;
const MOVED_KM = 0.015;
const WATCH_OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 15_000, timeout: 30_000 };
const HIDDEN_UPLOAD = new Error("Location upload skipped while hidden");
const STOP_DEADLINE_MS = 8_000;
const STOP_RETRY_MS = 15_000;
/** In these the server may hold a position. */
const MAY_SHOW: readonly LiveShareStatus[] = ["paused", "asking", "on", "no-signal", "failed", "stopping"];

/** The private route. A Plan seat rides its HttpOnly cookie, renewed once if the sign-in lapsed; an Open Crew seat rides the account. */
export const liveLocationRequest: Request = (seat, method, body, signal, options = {}) => {
  const base = `/api/plans/${encodeURIComponent(seat.planId)}/live-location`;
  const init: RequestInit = {
    method, cache: "no-store", credentials: "same-origin", signal,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  };
  const beforeSend = () => {
    if (method === "PUT" && document.visibilityState !== "visible") throw HIDDEN_UPLOAD;
  };
  if (seat.via === "crew") {
    return authedFetch(`${base}?via=crew`, init, { requiresIdentity: true, beforeSend: () => { beforeSend(); options.onStep?.(); } });
  }
  return fetchPlanSeat(base, init, { beforeSend, onStep: options.onStep, skipAccountWait: options.departing, seat: seat.memberToken || PLAN_HTTP_ONLY_SESSION });
};

type Session = Expiry & {
  seat: LiveLocationSeat;
  ownerSignal: AbortSignal;
  onOwnerChange: () => void;
  geolocation: Geolocation;
  request: Request;
  now: () => number;
  endWatch: (() => void) | null;
  heartbeat: ReturnType<typeof setInterval> | null;
  sent: { at: number; fix: PlanLiveLocationFix } | null;
  pending: PlanLiveLocationFix | null;
  inFlight: Promise<Response> | null;
  /** The tap that began this share, until the server has taken a position from it. */
  startAt: number | null;
};

let session: Session | null = null;
type Stopping = Expiry & { noted: boolean; promise: Promise<Response> | null; retry: ReturnType<typeof setTimeout> | null; seat: LiveLocationSeat; request: Request; ownerSignal: AbortSignal; onOwnerChange: () => void };
const stopping = new Map<string, Stopping>();
const OFF_SNAPSHOT: LiveShareSnapshot = { planId: null, status: "off", stopUnconfirmed: false };
const snapshots = new Map<string, { view: LiveShareSnapshot; seat: LiveLocationSeat | null; ownerSignal: AbortSignal }>();
const listeners = new Set<() => void>();
type LeftLive = { planId: string; endsAt: string | null };
const leftLive = new Map<string, { endsAt: number | null; expiry: ReturnType<typeof setTimeout> | null }>();
let leftLiveView: readonly LeftLive[] = [];

function refreshLeftLive(): void {
  leftLiveView = [...leftLive].map(([planId, entry]) => ({ planId, endsAt: entry.endsAt === null ? null : new Date(entry.endsAt).toISOString() }));
}

function forgetLeftLive(planId: string): boolean {
  const entry = leftLive.get(planId);
  if (!entry) return false;
  if (entry.expiry !== null) clearTimeout(entry.expiry);
  leftLive.delete(planId);
  refreshLeftLive();
  storeLeftLive();
  return true;
}

function storeLeftLive(): void {
  try {
    if (leftLiveView.length) safeLocalStorage()?.setItem(LEFT_LIVE_KEY, JSON.stringify(leftLiveView));
    else safeLocalStorage()?.removeItem(LEFT_LIVE_KEY);
  } catch {
    // The warning still shows in this tab.
  }
}

/** The warning outlives a reload, and the account change that wrote it. */
function takeInLeftLive(): void {
  try {
    for (const { planId, endsAt } of JSON.parse(safeStorageGet(safeLocalStorage(), LEFT_LIVE_KEY) ?? "[]") as LeftLive[]) {
      if (typeof planId === "string" && !leftLive.has(planId)) rememberLeftLive(planId, endsAt === null ? null : Date.parse(endsAt));
    }
  } catch {
    return;
  }
  storeLeftLive();
  for (const listener of listeners) listener();
}

/** Shares whose account left before Stop went through. Each may still show until its night ends. */
export function liveSharesLeftLive(): readonly LeftLive[] {
  return leftLiveView;
}

/** The person has read the notice. The share still ends with its night. */
export function dismissLeftLive(planId: string): void {
  if (forgetLeftLive(planId)) for (const listener of listeners) listener();
}

function rememberLeftLive(planId: string, endsAt: number | null): void {
  forgetLeftLive(planId);
  const now = Date.now();
  if (endsAt !== null && endsAt <= now) return;
  const expiry = endsAt === null ? null : setTimeout(() => {
    if (leftLive.get(planId)?.expiry !== expiry) return;
    forgetLeftLive(planId);
    // The next account may share on this Plan by now, and its share is not over.
    if (liveShareSnapshot(planId).status === "left-live") publish(planId, "ended");
    for (const listener of listeners) listener();
  }, endsAt - now);
  leftLive.set(planId, { endsAt, expiry });
  refreshLeftLive();
  storeLeftLive();
}

function publish(planId: string, status: LiveShareStatus, seat?: LiveLocationSeat): void {
  // Another account may open the same Plan. Only a share that is over clears the warning.
  if ((status === "off" || status === "ended") && forgetLeftLive(planId)) for (const listener of listeners) listener();
  const previous = snapshots.get(planId);
  const stopUnconfirmed = stopping.has(planId);
  if (previous?.view.status === status && previous.view.stopUnconfirmed === stopUnconfirmed &&
    (!seat || previous.ownerSignal === readProviderAccountSignal())) return;
  snapshots.set(planId, {
    view: { planId, status, stopUnconfirmed },
    seat: seat ?? previous?.seat ?? null,
    ownerSignal: seat ? readProviderAccountSignal() : previous?.ownerSignal ?? readProviderAccountSignal(),
  });
  if (!session && !stopping.size) {
    for (const [id, state] of snapshots) {
      if (state.view.status === "busy") snapshots.delete(id);
    }
  }
  for (const listener of listeners) listener();
}

export function subscribeLiveShare(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function liveShareSnapshot(planId: string): LiveShareSnapshot {
  return snapshots.get(planId)?.view ?? OFF_SNAPSHOT;
}

export function liveShareCrewStopSeat(): LiveLocationSeat | null {
  const ownerSignal = readProviderAccountSignal();
  for (const snapshot of snapshots.values()) {
    if (snapshot.ownerSignal !== ownerSignal || ownerSignal.aborted || snapshot.seat?.via !== "crew") continue;
    if (MAY_SHOW.includes(snapshot.view.status)) return snapshot.seat;
  }
  return null;
}

function halt(current: Session): void {
  current.ownerSignal.removeEventListener("abort", current.onOwnerChange);
  current.endWatch?.();
  if (current.heartbeat !== null) clearInterval(current.heartbeat);
  if (current.expiry !== null) clearTimeout(current.expiry);
  current.endWatch = null;
  current.heartbeat = null;
  current.expiry = null;
  current.pending = null;
  if (session === current) session = null;
}

function endLiveLocationShare(planId: string): void {
  const current = session?.seat.planId === planId ? session : null;
  const stop = stopping.get(planId);
  if (current) halt(current);
  if (stop) {
    if (stop.expiry !== null) clearTimeout(stop.expiry);
    if (stop.retry !== null) clearTimeout(stop.retry);
    stop.ownerSignal.removeEventListener("abort", stop.onOwnerChange);
    stopping.delete(planId);
  }
  if (typeof window !== "undefined") {
    forgetLiveLocationNight(planId);
    dropLiveShareMark(planId);
  }
  if (current || stop || liveShareSnapshot(planId).status === "paused") publish(planId, "ended");
}

function setExpiry(planId: string, target: Expiry, endsAt: number | null, now = Date.now()): void {
  if (endsAt === null || !Number.isFinite(endsAt)) return;
  if (endsAt <= now) {
    endLiveLocationShare(planId);
    return;
  }
  if (target.endsAt === endsAt && target.expiry !== null) return;
  if (target.expiry !== null) clearTimeout(target.expiry);
  target.endsAt = endsAt;
  target.expiry = setTimeout(() => endLiveLocationShare(planId), endsAt - now);
}

export function reconcileLiveLocationShare(seat: LiveLocationSeat, view: PlanLiveLocationView): void {
  const { planId } = seat;
  // A stored note is older than this answer. Its asked Stop goes out, and nothing below may undo that.
  takeInLiveShareMarks();
  if (!view.live) {
    endLiveLocationShare(planId);
    return;
  }
  const target = session?.seat.planId === planId ? session : stopping.get(planId);
  amendLiveShareMark(planId, { ...(view.endsAt ? { endsAt: view.endsAt } : {}), ...(view.title ? { title: view.title } : {}) });
  if (target) setExpiry(planId, target, view.endsAt === null ? null : Date.parse(view.endsAt));
  else if (view.sharing) {
    // Shared from another device, or from before its note was lost. Stop must still be on the map.
    if (!readLiveShareMark(planId)) {
      keepLiveShareMark({ planId, via: seat.via, stopAsked: false, held: true, endsAt: view.endsAt ?? dayFromNow(), ...(view.title ? { title: view.title } : {}) });
    }
    const previous = snapshots.get(planId);
    const ownerSignal = readProviderAccountSignal();
    if (previous?.ownerSignal === ownerSignal && previous.seat &&
      ["paused", "failed"].includes(previous.view.status)) return;
    showPaused(seat);
  } else if (liveShareSnapshot(planId).status === "paused" && readLiveShareMark(planId)?.held !== false) {
    dropLiveShareMark(planId);
    publish(planId, "off");
  }
}

function dayFromNow(): string {
  return new Date(Date.now() + DAY_MS).toISOString();
}

function showPaused(seat: LiveLocationSeat): void {
  const ownerSignal = readProviderAccountSignal();
  publish(seat.planId, "paused", seat);
  ownerSignal.addEventListener("abort", () => {
    const snapshot = snapshots.get(seat.planId);
    if (snapshot?.ownerSignal === ownerSignal && snapshot.view.status === "paused") publish(seat.planId, "off");
  }, { once: true });
}

async function send(current: Session, fix: PlanLiveLocationFix): Promise<void> {
  if (document.visibilityState !== "visible") {
    current.pending = null;
    return;
  }
  if (current.inFlight) {
    current.pending = fix;
    return;
  }
  if (readLiveShareMark(current.seat.planId)?.stopAsked !== false) {
    // Another tab asked for a Stop or confirmed one, the account left, or site data was cleared. No note, no share.
    void stopLiveLocationShare(current.seat).catch(() => undefined);
    return;
  }
  try {
    current.inFlight = current.request(current.seat, "PUT", current.startAt === null ? fix : { ...fix, startAt: current.startAt });
    const response = await current.inFlight;
    if (session !== current) return;
    if (response.ok) {
      current.startAt = null;
      amendLiveShareMark(current.seat.planId, { held: true });
      const view = parsePlanLiveLocationView(await response.json().catch(() => null));
      if (session !== current) return;
      if (view) reconcileLiveLocationShare(current.seat, view);
      if (session !== current) return;
      current.sent = { at: current.now(), fix };
      startHeartbeat(current);
      publish(current.seat.planId, "on");
    } else if (response.status === 409) {
      const error: unknown = await response.json().catch(() => null);
      if (session !== current) return;
      if (error && typeof error === "object" && "code" in error && error.code === "PLAN_LIVE_LOCATION_STOPPED") {
        halt(current);
        dropLiveShareMark(current.seat.planId);
        publish(current.seat.planId, "off");
      } else endLiveLocationShare(current.seat.planId);
    } else if (response.status === 404 || current.startAt !== null) {
      halt(current);
      publish(current.seat.planId, "failed");
    } else {
      publish(current.seat.planId, "no-signal");
    }
  } catch (error) {
    if (error === HIDDEN_UPLOAD) {
      current.pending = null;
      return;
    }
    if (session === current) {
      const failedStart = current.startAt !== null;
      if (failedStart) halt(current);
      publish(current.seat.planId, failedStart ? "failed" : "no-signal");
    }
  } finally {
    current.inFlight = null;
  }
  const next = current.pending;
  current.pending = null;
  if (next && session === current) await send(current, next);
}

function shouldSend(current: Session, fix: PlanLiveLocationFix): boolean {
  if (!current.sent) return true;
  const age = current.now() - current.sent.at;
  if (age >= LIVE_LOCATION_HEARTBEAT_MS) return true;
  const moved = haversineKm([current.sent.fix.longitude, current.sent.fix.latitude], [fix.longitude, fix.latitude]);
  return age >= LIVE_LOCATION_SEND_MS && moved >= MOVED_KM;
}

function onFix(current: Session, position: GeolocationPosition): void {
  if (session !== current) return;
  const fix: PlanLiveLocationFix = {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    accuracyM: Number.isFinite(position.coords.accuracy) ? Math.round(position.coords.accuracy) : null,
  };
  if (liveShareSnapshot(current.seat.planId).status !== "on" && current.sent) publish(current.seat.planId, "on");
  if (shouldSend(current, fix)) void send(current, fix);
}

function onError(current: Session, error: GeolocationPositionError): void {
  if (session !== current) return;
  if (error.code !== PERMISSION_DENIED) {
    // A timeout or a lost fix is a blip. The watch keeps running and the crew
    // keeps the last position, labelled with its age.
    publish(current.seat.planId, "no-signal");
    return;
  }
  void stopLiveLocationShare(current.seat).then((response) => {
    if (!current.ownerSignal.aborted && response.ok && liveShareSnapshot(current.seat.planId).status === "off") {
      publish(current.seat.planId, "denied");
    }
  }).catch(() => undefined);
}

/** Runs on the person's tap. This is the only place the browser is asked for location. */
export function startLiveLocationShare(seat: LiveLocationSeat, deps: Deps = {}): void {
  takeInLiveShareMarks();
  if (stopping.has(seat.planId)) return;
  if ((session && session.seat.planId !== seat.planId) || stopping.size) {
    publish(seat.planId, "busy");
    return;
  }
  const geolocation = deps.geolocation !== undefined ? deps.geolocation
    : typeof navigator !== "undefined" ? navigator.geolocation ?? null : null;
  if (session) return;
  const ownerSignal = readProviderAccountSignal();
  if (!geolocation) {
    publish(seat.planId, "unsupported");
    return;
  }
  if (!keepLiveShareMark({ planId: seat.planId, via: seat.via, stopAsked: false, held: false, endsAt: deps.endsAt ?? dayFromNow(), ...(deps.title ? { title: deps.title } : {}) })) {
    publish(seat.planId, "unstored");
    return;
  }
  const request = deps.request ?? liveLocationRequest;
  const now = deps.now ?? Date.now;
  const current: Session = {
    seat, ownerSignal,
    onOwnerChange: () => {
      halt(current);
      publish(seat.planId, "off");
    },
    geolocation,
    request: (target, method, body, signal = ownerSignal, options) => {
      if (ownerSignal.aborted) return Promise.reject(ownerSignal.reason);
      return request(target, method, body, signal, options);
    },
    now,
    endWatch: null, heartbeat: null, sent: null, pending: null, inFlight: null, startAt: now(), endsAt: null, expiry: null,
  };
  session = current;
  ownerSignal.addEventListener("abort", current.onOwnerChange, { once: true });
  setExpiry(seat.planId, current, deps.endsAt ? Date.parse(deps.endsAt) : null, now());
  if (session !== current) return;
  publish(seat.planId, "asking", seat);
  current.endWatch = watchCurrentPosition((position) => onFix(current, position), (error) => onError(current, error), WATCH_OPTIONS, geolocation);
  startHeartbeat(current);
}

/**
 * A phone standing still reports nothing, so the crew would see an old dot. A watch that starts
 * again reports at once. Counted from the last send: a fixed minute finds that send too recent.
 */
function startHeartbeat(current: Session): void {
  if (current.heartbeat !== null) clearInterval(current.heartbeat);
  current.heartbeat = setInterval(() => {
    if (session === current && document.visibilityState === "visible") renewLocationWatches();
  }, LIVE_LOCATION_HEARTBEAT_MS);
}

/** Stops the watch and deletes the position for everyone. */
export async function stopLiveLocationShare(seat: LiveLocationSeat, deps: Pick<Deps, "request" | "endsAt"> & { departing?: boolean } = {}): Promise<Response> {
  const pending = stopping.get(seat.planId);
  if (pending?.promise) return (await pending.promise).clone();
  const current = session?.seat.planId === seat.planId ? session : null;
  const request = current?.request ?? deps.request ?? pending?.request ?? liveLocationRequest;
  const ownerSignal = readProviderAccountSignal();
  const knownEnd = deps.endsAt ?? readLiveShareMark(seat.planId)?.endsAt;
  const endsAt = current?.endsAt ?? pending?.endsAt ?? (knownEnd ? Date.parse(knownEnd) : null);
  if (pending) {
    ownerSignal.removeEventListener("abort", pending.onOwnerChange);
    if (pending.expiry !== null) clearTimeout(pending.expiry);
    if (pending.retry !== null) clearTimeout(pending.retry);
  }
  if (current) halt(current);
  // Every share begins with a note on this device.
  const noted = Boolean(current || pending?.noted || readLiveShareMark(seat.planId));
  amendLiveShareMark(seat.planId, { stopAsked: true });
  const stop: Stopping = {
    noted, promise: null, retry: null, endsAt: null, expiry: null,
    seat: current?.seat ?? pending?.seat ?? seat, request, ownerSignal,
    onOwnerChange: () => {
      if (stopping.get(seat.planId) !== stop) return;
      if (stop.expiry !== null) clearTimeout(stop.expiry);
      if (stop.retry !== null) clearTimeout(stop.retry);
      stopping.delete(seat.planId);
      // Another tab took the note away with its own confirmed Stop, so the spot is gone.
      if (stop.noted && !readLiveShareMark(seat.planId) && !safeStorageGet(safeLocalStorage(), LEFT_LIVE_KEY)?.includes(seat.planId)) {
        publish(seat.planId, "off");
        return;
      }
      // The account left before Stop went through, so the spot may still show.
      rememberLeftLive(seat.planId, stop.endsAt);
      publish(seat.planId, "left-live");
    },
  };
  stopping.set(seat.planId, stop);
  ownerSignal.addEventListener("abort", stop.onOwnerChange, { once: true });
  setExpiry(seat.planId, stop, endsAt);
  const deletion = Promise.resolve().then(async () => {
    const controller = new AbortController();
    const signal = compositeActionSignal([ownerSignal, controller.signal]);
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      if (ownerSignal.aborted) throw ownerSignal.reason;
      let expire!: (error: unknown) => void;
      const timeout = new Promise<never>((_resolve, reject) => { expire = reject; });
      // Each step (a send, a renewal) gets its own limit, so a slow but working Stop is not called failed.
      const step = () => {
        if (controller.signal.aborted) return;
        clearTimeout(deadline);
        deadline = setTimeout(() => {
          const error = new DOMException("Location Stop timed out.", "TimeoutError");
          controller.abort(error);
          expire(error);
        }, STOP_DEADLINE_MS);
      };
      step();
      const response = await Promise.race([
        request(stop.seat, "DELETE", undefined, signal, { departing: deps.departing, onStep: step }),
        timeout,
      ]);
      if (stopping.get(seat.planId) === stop) {
        if (response.ok) {
          if (stop.expiry !== null) clearTimeout(stop.expiry);
          stopping.delete(seat.planId);
          dropLiveShareMark(seat.planId);
          ownerSignal.removeEventListener("abort", stop.onOwnerChange);
        } else {
          stop.promise = null;
          if (response.status >= 500 || response.status === 429) retryLater(stop);
        }
        publish(seat.planId, response.ok ? "off" : "failed");
      }
      return response;
    } catch (error) {
      if (stopping.get(seat.planId) === stop) {
        stop.promise = null;
        retryLater(stop);
        publish(seat.planId, "failed");
      }
      throw error;
    } finally {
      clearTimeout(deadline);
    }
  });
  stop.promise = deletion;
  if (stopping.get(seat.planId) === stop) publish(seat.planId, "stopping", stop.seat);
  return (await deletion).clone();
}

async function stopOwnedLiveLocation(): Promise<void> {
  takeInLiveShareMarks({ departing: true });
  const ownerSignal = readProviderAccountSignal();
  const seats = [...snapshots.values()]
    .filter((snapshot) => snapshot.ownerSignal === ownerSignal && snapshot.seat && MAY_SHOW.includes(snapshot.view.status))
    .map((snapshot) => snapshot.seat!);
  await Promise.allSettled(seats.map((seat) => stopLiveLocationShare(seat, { departing: true })));
}

onLiveLocationDeparture(stopOwnedLiveLocation, takeInLeftLive);

function retryLater(stop: Stopping): void {
  stop.retry = setTimeout(() => sendStop(stop), STOP_RETRY_MS);
}

function sendStop(stop: Stopping): void {
  if (stopping.get(stop.seat.planId) !== stop || stop.promise) return;
  void stopLiveLocationShare(stop.seat).catch(() => undefined);
}

/** A new position needs a new start, and no start is allowed while a Stop is unconfirmed. So the Stop always goes first. */
function sendWaitingStops(): void {
  for (const stop of [...stopping.values()]) sendStop(stop);
}

/**
 * Every way in calls this before it reads or writes a note. After a reload, or
 * from another tab, it shows a noted share as paused and sends a Stop the
 * person already asked for.
 */
export function takeInLiveShareMarks({ marks = readLiveShareMarks(), departing }: { marks?: LiveShareMark[]; departing?: boolean } = {}): void {
  for (const { planId, via, endsAt, stopAsked } of marks) {
    const seat: LiveLocationSeat = { planId, via };
    if (stopAsked) {
      if (!stopping.get(planId)) void stopLiveLocationShare(seat, { endsAt, departing }).catch(() => undefined);
    } else if (session?.seat.planId !== planId && !stopping.has(planId) && !MAY_SHOW.includes(liveShareSnapshot(planId).status)) showPaused(seat);
  }
}

/** With nobody's tap behind it, a note is taken in only for the account it belongs to. */
function takeInOwnMarks(): void {
  if (providerOwnsSession("supabase", deviceAccountOwner(safeLocalStorage()))) takeInLiveShareMarks();
}

if (typeof window !== "undefined") {
  takeInLeftLive();
  takeInOwnMarks();
  subscribeProviderIdentityRevision(takeInOwnMarks);
  window.addEventListener("online", sendWaitingStops);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") sendWaitingStops(); });
  subscribeLiveShareMarks((fromAnotherTab) => {
    if (!fromAnotherTab) return;
    takeInLiveShareMarks({ marks: fromAnotherTab.filter((mark) => mark.stopAsked) });
    const planId = session?.seat.planId;
    if (session && !fromAnotherTab.some((mark) => mark.planId === planId) && !readLiveShareMark(planId!)) {
      void stopLiveLocationShare(session.seat).catch(() => undefined);
    }
  });
}
