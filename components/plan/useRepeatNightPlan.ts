"use client";

import { trackPlanCreation, type PlanCreationResponse } from "@/lib/planAnalytics";
import { useCallback, useRef, useState } from "react";

import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import type { PlanState } from "@/lib/plan";
import { isPlanInviteRsvpSummary } from "@/lib/planInvite";
import { planInviteShareUrl } from "@/lib/planCrewInviteUrl";
import { refreshPlanInviteToken } from "@/lib/planInviteTokenClient";
import { fetchPlanSeat, restorePlanCapability, writePlanCapability } from "@/lib/planSessionCapability";
import { repeatNightTitle, type RepeatPub } from "@/lib/repeatNight";
import { safeSessionStorage, safeStorageGet } from "@/lib/safeStorage";
import { crewIdempotencyKey } from "@/lib/socialCrewsUi";

const FAILED = "Couldn’t make your invite. Try again.";
const NOT_SAVED = "Couldn’t save that. Try again.";
const NOT_CANCELLED = "Couldn’t cancel that. Try again.";
const CHANGED = "You’ve changed this night since. Open your plan to edit it.";
const REPLIED = "Friends have this night now. Open your plan to change it.";
const NO_PLAN = { planId: null, shared: false, request: null };

/** Cancels by Plan id, from any sheet in this tab: true once the night is called off. */
const cancels = new Map<string, Promise<boolean>>();

/** The next night as this tab holds it. It outlives a reload, so one tap never makes two Plans. */
export type RepeatNightDraft = {
  pub: RepeatPub;
  startTime: string;
  planId: string | null;
  shared: boolean;
  /** The create request in flight or unanswered. The same body reuses the same key. */
  request: { key: string; body: string } | null;
};

/** `kept`: the refusal will not change, so the action that asked can go. */
type Result<T> = ({ ok: true } & T) | { ok: false; message: string; kept?: true };

async function readPlan(planId: string): Promise<(PlanState & { inviteToken?: unknown }) | null> {
  await restorePlanCapability(planId);
  const read = await fetchPlanSeat(`/api/plans/${planId}`, { cache: "no-store" });
  const current = await read.json().catch(() => null) as PlanState | null;
  return read.ok && current?.plan && Array.isArray(current.stops) ? current : null;
}

/** The host has built this night up on its own page. A change or a cancel from here could drop their work. */
function builtUp(current: PlanState, pub: RepeatPub): boolean {
  return current.stops.length !== 1 || current.stops[0]?.venueId !== pub.venueId;
}

/** Why this night stays, or null when nobody else has it yet. It throws when the night or its replies cannot be read. */
async function whyKept(planId: string, pub: RepeatPub, startTime: string): Promise<string | null> {
  const current = await readPlan(planId);
  if (!current || !Array.isArray(current.crew) || typeof current.inviteToken !== "string") throw new Error("Plan unread");
  if (builtUp(current, pub) || Date.parse(current.plan.startTime) !== Date.parse(startTime)) return CHANGED;
  if (current.crew.length > 1) return REPLIED;
  const read = await fetch(`/api/invite/${encodeURIComponent(current.inviteToken)}/rsvp`, { cache: "no-store" });
  const replies = await read.json().catch(() => null) as { summary?: unknown } | null;
  if (!read.ok || !isPlanInviteRsvpSummary(replies?.summary)) throw new Error("Replies unread");
  return replies.summary.guests.length ? REPLIED : null;
}

function readDraft(key: string): RepeatNightDraft | null {
  try {
    const draft = JSON.parse(safeStorageGet(safeSessionStorage(), key) ?? "null") as RepeatNightDraft | null;
    return draft && typeof draft.pub?.venueId === "string" && typeof draft.pub.name === "string"
      && Date.parse(draft.startTime) > Date.now() ? draft : null;
  } catch {
    return null;
  }
}

export function useRepeatNightPlan(storageKey: string, initial: { pub: RepeatPub; startTime: string }) {
  const [draft, setDraft] = useState<RepeatNightDraft>(
    () => readDraft(storageKey) ?? { ...initial, planId: null, shared: false, request: null },
  );
  const held = useRef(draft);
  const made = useRef(false);

  const save = useCallback((next: Partial<RepeatNightDraft>) => {
    held.current = { ...held.current, ...next };
    try {
      safeSessionStorage()?.setItem(storageKey, JSON.stringify(held.current));
    } catch {
      // Storage may be blocked. The night still works until this tab reloads.
    }
    setDraft(held.current);
  }, [storageKey]);

  /** Make the private Plan once, then answer with its invite link. `made`: this sheet made the Plan. */
  const invite = useCallback(async (planBody: Record<string, unknown>): Promise<Result<{ url: string; made: boolean }>> => {
    const signal = readProviderAccountSignal();
    try {
      let { planId } = held.current;
      // A night on its way out is never shown again. Its cancel answers first, then a new Plan is made.
      if (planId && await cancels.get(planId)) {
        save(NO_PLAN);
        planId = null;
      }
      while (!planId) {
        const body = JSON.stringify(planBody);
        const request = held.current.request?.body === body ? held.current.request : { key: crewIdempotencyKey("repeat"), body };
        save({ request });
        const response = await authedActionFetch("/api/plans", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", "idempotency-key": request.key },
          body,
        }, { requiresIdentity: true });
        const created = await response.json().catch(() => null) as PlanCreationResponse | null;
        if (signal.aborted) return { ok: false, message: FAILED };
        const id = created?.plan?.plan?.id;
        if (!response.ok || typeof id !== "string") return { ok: false, message: errorMessageFrom(created, FAILED) };
        trackPlanCreation(created?.created, created?.plan?.stops);
        // The held key can answer with a Plan that another sheet is calling off. The next round takes a new key.
        if (await cancels.get(id)) {
          save(NO_PLAN);
          continue;
        }
        if (typeof created?.memberToken === "string") {
          writePlanCapability(id, { token: created.memberToken, collaborationAuthorized: true, role: "host" });
        }
        planId = id;
        made.current = true;
        save({ planId, request: null });
      }
      await restorePlanCapability(planId);
      const token = await refreshPlanInviteToken(planId, {
        venueId: held.current.pub.venueId, startTime: held.current.startTime,
      });
      const url = signal.aborted ? null : planInviteShareUrl(token, window.location.href);
      return url ? { ok: true, url, made: made.current } : { ok: false, message: offlineOrMessage(FAILED) };
    } catch {
      return { ok: false, message: offlineOrMessage(FAILED) };
    }
  }, [save]);

  /** Change the time or pub. Once the Plan exists it changes too, so the link already sent stays right. */
  const change = useCallback(async (next: { pub?: RepeatPub; startTime?: string }): Promise<Result<object>> => {
    const { planId } = held.current;
    if (!planId) {
      save(next);
      return { ok: true };
    }
    const signal = readProviderAccountSignal();
    try {
      const current = await readPlan(planId);
      if (signal.aborted || !current) return { ok: false, message: offlineOrMessage(NOT_SAVED) };
      if (builtUp(current, held.current.pub)) return { ok: false, message: CHANGED };
      const savedTime = Date.parse(current.plan.startTime);
      if (savedTime !== Date.parse(held.current.startTime)) {
        // The first write may have succeeded even if its reply never arrived.
        if (!next.pub && next.startTime && savedTime === Date.parse(next.startTime)) {
          save(next);
          return { ok: true };
        }
        return { ok: false, message: CHANGED };
      }
      const renamed = current.plan.title !== repeatNightTitle(held.current.pub.name);
      const response = await fetchPlanSeat(`/api/plans/${planId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          expectedRouteRevision: Number(current.plan.routeRevision ?? 1),
          planDetails: {
            title: next.pub && !renamed ? repeatNightTitle(next.pub.name) : current.plan.title,
            startTime: next.startTime ?? current.plan.startTime,
          },
          ...(next.pub ? { stops: [{ venueId: next.pub.venueId, venueName: next.pub.name }] } : {}),
        }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) return { ok: false, message: errorMessageFrom(body, NOT_SAVED) };
      if (!signal.aborted) save(next);
      return { ok: true };
    } catch {
      return { ok: false, message: offlineOrMessage(NOT_SAVED) };
    }
  }, [save]);

  /**
   * Call off a night that nobody else has yet. A link already sent then says that the plan was cancelled.
   * A night that was shared, built up or replied to stays: there is no way back from a cancel.
   */
  const cancel = useCallback(async (): Promise<Result<object>> => {
    const { planId, pub, shared } = held.current;
    if (!planId) return { ok: true };
    if (shared) return { ok: false, message: REPLIED, kept: true };
    const work = (async (): Promise<Result<object>> => {
      try {
        const kept = await whyKept(planId, pub, held.current.startTime);
        if (kept) return { ok: false, message: kept, kept: true };
        const response = await fetchPlanSeat(`/api/plans/${planId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ status: "abandoned" }),
        });
        const body: unknown = await response.json().catch(() => null);
        return response.ok ? { ok: true } : { ok: false, message: errorMessageFrom(body, NOT_CANCELLED) };
      } catch {
        return { ok: false, message: offlineOrMessage(NOT_CANCELLED) };
      }
    })();
    cancels.set(planId, work.then((result) => result.ok));
    const result = await work;
    if (result.ok) save(NO_PLAN);
    else cancels.delete(planId);
    return result;
  }, [save]);

  return { draft, invite, change, cancel, markShared: useCallback(() => save({ shared: true }), [save]) };
}
