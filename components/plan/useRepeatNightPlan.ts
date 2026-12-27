"use client";

import { useCallback, useRef, useState } from "react";

import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import type { PlanState } from "@/lib/plan";
import { planInviteShareUrl } from "@/lib/planCrewInviteUrl";
import { refreshPlanInviteToken } from "@/lib/planInviteTokenClient";
import { fetchPlanSeat, restorePlanCapability, writePlanCapability } from "@/lib/planSessionCapability";
import { repeatNightTitle, type RepeatPub } from "@/lib/repeatNight";
import { safeSessionStorage, safeStorageGet } from "@/lib/safeStorage";
import { crewIdempotencyKey } from "@/lib/socialCrewsUi";

const FAILED = "Couldn’t make your invite. Try again.";
const NOT_SAVED = "Couldn’t save that. Try again.";
const NOT_CANCELLED = "Couldn’t cancel that. Try again.";

/** The next night as this tab holds it. It outlives a reload, so one tap never makes two Plans. */
export type RepeatNightDraft = {
  pub: RepeatPub;
  startTime: string;
  planId: string | null;
  shared: boolean;
  /** The create request in flight or unanswered. The same body reuses the same key. */
  request: { key: string; body: string } | null;
};

type Result<T> = ({ ok: true } & T) | { ok: false; message: string };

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

  const save = useCallback((next: Partial<RepeatNightDraft>) => {
    held.current = { ...held.current, ...next };
    try {
      safeSessionStorage()?.setItem(storageKey, JSON.stringify(held.current));
    } catch {
      // Storage may be blocked. The night still works until this tab reloads.
    }
    setDraft(held.current);
  }, [storageKey]);

  /** Make the private Plan once, then answer with its invite link. */
  const invite = useCallback(async (planBody: Record<string, unknown>): Promise<Result<{ url: string }>> => {
    const signal = readProviderAccountSignal();
    try {
      let { planId } = held.current;
      if (!planId) {
        const body = JSON.stringify(planBody);
        const request = held.current.request?.body === body ? held.current.request : { key: crewIdempotencyKey("repeat"), body };
        save({ request });
        const response = await authedActionFetch("/api/plans", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json", "idempotency-key": request.key },
          body,
        }, { requiresIdentity: true });
        const created = await response.json().catch(() => null) as { plan?: { plan?: { id?: unknown } }; memberToken?: unknown } | null;
        if (signal.aborted) return { ok: false, message: FAILED };
        const id = created?.plan?.plan?.id;
        if (!response.ok || typeof id !== "string") return { ok: false, message: errorMessageFrom(created, FAILED) };
        if (typeof created?.memberToken === "string") {
          writePlanCapability(id, { token: created.memberToken, collaborationAuthorized: true, role: "host" });
        }
        planId = id;
        save({ planId, request: null });
      }
      await restorePlanCapability(planId);
      const token = await refreshPlanInviteToken(planId);
      const url = signal.aborted ? null : planInviteShareUrl(token, window.location.href);
      return url ? { ok: true, url } : { ok: false, message: offlineOrMessage(FAILED) };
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
      await restorePlanCapability(planId);
      const read = await fetchPlanSeat(`/api/plans/${planId}`, { cache: "no-store" });
      const current = await read.json().catch(() => null) as PlanState | null;
      if (signal.aborted || !read.ok || !current?.plan || !Array.isArray(current.stops)) return { ok: false, message: offlineOrMessage(NOT_SAVED) };
      const [stop, ...more] = current.stops;
      // The host has built this night up on its own page. Changing it here could drop their work.
      if (more.length || stop?.venueId !== held.current.pub.venueId) {
        return { ok: false, message: "You’ve changed this night since. Open your plan to edit it." };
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

  /** Call the night off. A link already sent then says that the plan was cancelled. */
  const cancel = useCallback(async (): Promise<Result<object>> => {
    const { planId } = held.current;
    if (!planId) return { ok: true };
    try {
      await restorePlanCapability(planId);
      const response = await fetchPlanSeat(`/api/plans/${planId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "abandoned" }),
      });
      const body: unknown = await response.json().catch(() => null);
      if (!response.ok) return { ok: false, message: errorMessageFrom(body, NOT_CANCELLED) };
      save({ planId: null, shared: false, request: null });
      return { ok: true };
    } catch {
      return { ok: false, message: offlineOrMessage(NOT_CANCELLED) };
    }
  }, [save]);

  return { draft, invite, change, cancel, markShared: useCallback(() => save({ shared: true }), [save]) };
}
