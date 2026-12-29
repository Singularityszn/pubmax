"use client";

import { trackPlanCreation, type PlanCreationResponse } from "@/lib/planAnalytics";
import { useCallback, useRef, useState } from "react";

import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { rememberGuestPlan } from "@/lib/guestPlanDevice";
import { isPlanId } from "@/lib/planId";
import type { PlanState } from "@/lib/plan";
import { isPlanInviteRsvpSummary } from "@/lib/planInvite";
import { planInviteShareUrl } from "@/lib/planCrewInviteUrl";
import { clearPlanInviteToken, refreshRepeatInvite } from "@/lib/planInviteTokenClient";
import { fetchPlanSeat, restorePlanCapability, writePlanCapability } from "@/lib/planSessionCapability";
import { repeatNightTitle, type RepeatPub } from "@/lib/repeatNight";
import { matchesRepeat } from "@/lib/repeatPlanCheck";
import { safeSessionStorage, safeStorageGet } from "@/lib/safeStorage";
import { crewIdempotencyKey } from "@/lib/socialCrewsUi";

const FAILED = "Couldn’t make your invite. Try again.";
const NOT_SAVED = "Couldn’t save that. Try again.";
const KEPT = "This Plan has changed or has guests. Open the Plan to manage it.";
const NOT_CANCELLED = "Couldn’t cancel that. Try again.";
const cancelling = new Map<string, Promise<Result<object>>>();
const clearCancellations = () => cancelling.clear();

/** The next night as this tab holds it. It outlives a reload, so one tap never makes two Plans. */
export type RepeatNightDraft = {
  pub: RepeatPub;
  more: RepeatPub[];
  startTime: string;
  planId: string | null;
  shared: boolean;
  /** The create request in flight or unanswered. The same body reuses the same key. */
  request: { key: string; body: string } | null;
};

type Result<T> = ({ ok: true } & T) | { ok: false; message: string; kept?: true };

async function readPlan(planId: string, signal: AbortSignal) {
  const read = await fetchPlanSeat(`/api/plans/${planId}`, { cache: "no-store", signal });
  const current = await read.json().catch(() => null) as (PlanState & { inviteToken?: unknown }) | null;
  return !signal.aborted && read.ok && current?.plan?.id === planId && Array.isArray(current.stops) ? current : null;
}

/** Meet here can close before the host sees the invite. Check the night first, then let the server check again at the write. */
async function meetHereCancelToken(
  planId: string, expected: { venueIds: string[]; startTime: string }, issued: string | null, signal: AbortSignal,
): Promise<Result<{ token: string }>> {
  const current = await readPlan(planId, signal);
  if (!current || !Array.isArray(current.crew) || typeof current.inviteToken !== "string" || !current.inviteToken) {
    return { ok: false, message: offlineOrMessage(NOT_CANCELLED) };
  }
  const token = current.inviteToken;
  if (!matchesRepeat(current, planId, expected) || current.crew.length !== 1 || (issued && token !== issued)) {
    return { ok: false, message: KEPT, kept: true };
  }
  const read = await fetch(`/api/invite/${encodeURIComponent(token)}/rsvp`, { cache: "no-store", signal });
  const replies = await read.json().catch(() => null) as { summary?: unknown } | null;
  if (!read.ok || !isPlanInviteRsvpSummary(replies?.summary)) return { ok: false, message: offlineOrMessage(NOT_CANCELLED) };
  const { going, maybe } = replies.summary.counts;
  return going || maybe ? { ok: false, message: KEPT, kept: true } : { ok: true, token };
}

function readDraft(key: string): RepeatNightDraft | null {
  try {
    const draft = JSON.parse(safeStorageGet(safeSessionStorage(), key) ?? "null") as RepeatNightDraft | null;
    return draft && typeof draft.pub?.venueId === "string" && typeof draft.pub.name === "string"
      && (draft.planId === null || isPlanId(draft.planId))
      && (draft.more === undefined || (Array.isArray(draft.more) && draft.more.every(stop =>
        typeof stop?.venueId === "string" && typeof stop.name === "string")))
      && Number.isFinite(Date.parse(draft.startTime)) ? draft : null;
  } catch {
    return null;
  }
}

export function useRepeatNightPlan(
  storageKey: string, initial: { pub: RepeatPub; more?: RepeatPub[]; startTime: string },
  sourceId?: string, { guestHost = false }: { guestHost?: boolean } = {},
) {
  const reset = (): RepeatNightDraft => ({ ...initial, more: initial.more ?? [], planId: null, shared: false, request: null });
  const [restored] = useState(() => {
    const previous = readDraft(storageKey);
    if (!previous || previous.planId === sourceId || (previous.more ?? []).length !== (initial.more?.length ?? 0)) return null;
    if (!sourceId && previous.pub.venueId !== initial.pub.venueId) return null;
    if (Date.parse(previous.startTime) <= Date.now()) {
      if (sourceId) return null;
      // Start a fresh meetup but keep the last receipt. An unanswered save still needs its original request.
      if (previous.planId) return { previousPlan: { id: previous.planId, startTime: previous.startTime }, draft: reset() };
      if (typeof previous.request?.key !== "string" || typeof previous.request.body !== "string") return null;
    }
    return { previousPlan: null, draft: { ...previous, more: previous.more ?? [] } };
  });
  const [draft, setDraft] = useState<RepeatNightDraft>(() => restored?.draft ?? reset());
  const held = useRef(draft);
  const made = useRef(false);
  const issued = useRef<string | null>(null);

  const save = useCallback((next: Partial<RepeatNightDraft>) => {
    held.current = { ...held.current, ...next };
    try {
      safeSessionStorage()?.setItem(storageKey, JSON.stringify(held.current));
    } catch {
      // Storage may be blocked. The night still works until this tab reloads.
    }
    setDraft(held.current);
  }, [storageKey]);

  /** A lost response can outlive the meeting time. Never retry a create after the start. */
  async function checkSave(): Promise<Result<object>> {
    const { request, planId } = held.current;
    const signal = readProviderAccountSignal();
    const failed = { ok: false as const, message: "Couldn’t check this save. Try again." };
    if (!request || planId || sourceId) return failed;
    try {
      const response = await authedActionFetch("/api/plans", {
        method: "POST", signal,
        headers: { "content-type": "application/json", "idempotency-key": request.key },
        body: JSON.stringify({ checkSave: JSON.parse(request.body) }),
      }, { requiresIdentity: !guestHost });
      const saved = await response.json() as PlanCreationResponse;
      if (signal.aborted || request !== held.current.request) return failed;
      if (!response.ok) return { ok: false, message: errorMessageFrom(saved, failed.message) };
      const id = saved.plan?.plan?.id;
      if (saved.created !== false || !isPlanId(id) || typeof saved.memberToken !== "string") return failed;
      writePlanCapability(id, { token: saved.memberToken, collaborationAuthorized: true, role: "host" });
      if (guestHost) rememberGuestPlan(id);
      save({ planId: id, request: null });
      return { ok: true };
    } catch {
      return failed;
    }
  }

  /** A restored Plan can be shared again. Only the sheet that made it can cancel on early close. */
  const invite = useCallback(async (planBody: Record<string, unknown>): Promise<Result<{ url: string; token: string; night: PlanState; made: boolean }>> => {
    const signal = readProviderAccountSignal();
    try {
      let { planId } = held.current;
      const pending = planId && cancelling.get(planId);
      if (pending && (await pending).ok) {
        planId = null;
        save({ planId, request: null, shared: false });
      }
      if (signal.aborted) return { ok: false, message: FAILED };
      const body = JSON.stringify(planBody);
      let replay = held.current.request?.body === body ? held.current.request : null;
      while (!planId) {
        const request = replay ?? { key: crewIdempotencyKey("repeat"), body };
        save({ request });
        const response = await authedActionFetch("/api/plans", {
          method: "POST",
          signal,
          credentials: "same-origin",
          headers: { "content-type": "application/json", "idempotency-key": request.key },
          body,
        }, { requiresIdentity: !guestHost });
        const created = await response.json().catch(() => null) as PlanCreationResponse | null;
        if (signal.aborted) return { ok: false, message: FAILED };
        // A first validation refusal made no Plan. A refused retry cannot rule out the original save.
        if (!sourceId && !replay && response.status === 400 && typeof created?.error === "string") save({ request: null });
        const id = created?.plan?.plan?.id;
        if (!response.ok || !isPlanId(id) || id === sourceId) return { ok: false, message: errorMessageFrom(created, FAILED) };
        trackPlanCreation(created?.created, created?.plan?.stops);
        const cancellation = cancelling.get(id);
        const cancelled = cancellation && (await cancellation).ok;
        if (signal.aborted) return { ok: false, message: FAILED };
        if (cancelled) {
          save({ request: null, shared: false });
          if (!replay) return { ok: false, message: FAILED };
          replay = null;
          continue;
        }
        if (typeof created?.memberToken === "string") {
          writePlanCapability(id, { token: created.memberToken, collaborationAuthorized: true, role: "host" });
        }
        if (guestHost) rememberGuestPlan(id);
        planId = id;
        made.current = true;
        save({ planId, request: null });
      }
      await restorePlanCapability(planId);
      if (signal.aborted) return { ok: false, message: FAILED };
      const { pub, more, startTime } = held.current;
      const read = await refreshRepeatInvite(planId, { venueIds: [pub, ...more].map(stop => stop.venueId), startTime });
      const url = signal.aborted || cancelling.has(planId) || held.current.planId !== planId ? null : planInviteShareUrl(read?.token, window.location.href);
      if (!url || !read) return { ok: false, message: offlineOrMessage("Check the latest time and stops on your new Plan.") };
      issued.current = read.token;
      return { ok: true, url, made: made.current, ...read };
    } catch {
      return { ok: false, message: offlineOrMessage(FAILED) };
    }
  }, [guestHost, save, sourceId]);

  /** Change the time or pub. Once the Plan exists it changes too, so the link already sent stays right. */
  const change = useCallback(async (next: Partial<Pick<RepeatNightDraft, "pub" | "more" | "startTime">>): Promise<Result<object>> => {
    const { planId } = held.current;
    if (!planId) {
      save(next);
      return { ok: true };
    }
    const signal = readProviderAccountSignal();
    try {
      await restorePlanCapability(planId);
      const current = await readPlan(planId, signal);
      if (!current) return { ok: false, message: offlineOrMessage(NOT_SAVED) };
      const venueIds = [held.current.pub, ...held.current.more].map(stop => stop.venueId);
      // A time change may have succeeded even if its reply never arrived.
      if (!cancelling.has(planId) && !next.pub && !next.more && next.startTime
        && matchesRepeat(current, planId, { venueIds, startTime: next.startTime })) {
        save(next);
        return { ok: true };
      }
      if (cancelling.has(planId) || !matchesRepeat(current, planId, { venueIds, startTime: held.current.startTime })) {
        return { ok: false, message: "You’ve changed this night since. Open your plan to edit it." };
      }
      const renamed = current.plan.title !== repeatNightTitle(held.current.pub.name);
      const response = await fetchPlanSeat(`/api/plans/${planId}`, {
        method: "PATCH",
        signal,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          expectedRouteRevision: Number(current.plan.routeRevision ?? 1),
          planDetails: {
            title: next.pub && !renamed ? repeatNightTitle(next.pub.name) : current.plan.title,
            startTime: next.startTime ?? current.plan.startTime,
          },
          ...(next.pub || next.more ? { stops: [next.pub ?? held.current.pub, ...next.more ?? held.current.more].map(({ venueId, name }) => ({ venueId, venueName: name })) } : {}),
        }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) return { ok: false, message: errorMessageFrom(body, NOT_SAVED) };
      if (signal.aborted) return { ok: false, message: NOT_SAVED };
      save(next);
      return { ok: true };
    } catch {
      return { ok: false, message: offlineOrMessage(NOT_SAVED) };
    }
  }, [save]);

  async function cancel(): Promise<Result<object>> {
    const { planId, pub, more, startTime, shared } = held.current;
    if (shared || (planId && planId === sourceId)) return { ok: false, message: KEPT, kept: true };
    if (!planId) {
      save(reset());
      return { ok: true };
    }
    const pending = cancelling.get(planId);
    if (pending) return pending;
    const signal = readProviderAccountSignal();
    const work = (async (): Promise<Result<object>> => {
      await restorePlanCapability(planId);
      const venueIds = [pub, ...more].map(stop => stop.venueId);
      let inviteToken = issued.current;
      if (!sourceId) {
        const checked = await meetHereCancelToken(planId, { venueIds, startTime }, inviteToken, signal);
        if (!checked.ok) return checked;
        inviteToken = checked.token;
      } else if (!inviteToken) {
        inviteToken = (await refreshRepeatInvite(planId, { venueIds, startTime }))?.token ?? null;
      }
      if (!inviteToken || signal.aborted) return { ok: false, message: NOT_CANCELLED };
      if (held.current.shared || held.current.planId !== planId) return { ok: false, message: KEPT, kept: true };
      const response = await fetchPlanSeat(`/api/plans/${planId}`, {
        method: "PATCH", signal, headers: { "content-type": "application/json" },
        body: JSON.stringify({ cancelRepeat: { venueIds, startTime, title: repeatNightTitle(pub.name), inviteToken } }),
      });
      const body = await response.json().catch(() => null);
      if (signal.aborted) return { ok: false, message: NOT_CANCELLED };
      if (response.status === 409) return { ok: false, message: KEPT, kept: true };
      if (!response.ok || body?.cancelled !== true) return { ok: false, message: errorMessageFrom(body, NOT_CANCELLED) };
      clearPlanInviteToken(planId);
      issued.current = null;
      made.current = false;
      save(reset());
      return { ok: true };
    })().catch(() => ({ ok: false, message: offlineOrMessage(NOT_CANCELLED) } as const));
    cancelling.set(planId, work);
    // Another sheet can still receive the original save response after this cancellation.
    signal.addEventListener("abort", clearCancellations, { once: true });
    const result = await work;
    if (!result.ok && cancelling.get(planId) === work) cancelling.delete(planId);
    return result;
  }

  return { draft, previousPlan: restored?.previousPlan, invite, checkSave, change, cancel, markShared: useCallback(() => save({ shared: true }), [save]) };
}
