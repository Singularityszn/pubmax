"use client";

import { useCallback, useRef, useState } from "react";

import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { authedActionFetch } from "@/lib/authedFetch";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { isPlanId } from "@/lib/planId";
import type { PlanState } from "@/lib/plan";
import { planInviteShareUrl } from "@/lib/planCrewInviteUrl";
import { refreshRepeatInvite } from "@/lib/planInviteTokenClient";
import { fetchPlanSeat, restorePlanCapability, writePlanCapability } from "@/lib/planSessionCapability";
import { repeatNightTitle, type RepeatPub } from "@/lib/repeatNight";
import { safeSessionStorage, safeStorageGet } from "@/lib/safeStorage";
import { crewIdempotencyKey } from "@/lib/socialCrewsUi";

const FAILED = "Couldn’t make your invite. Try again.";
const NOT_SAVED = "Couldn’t save that. Try again.";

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

type Result<T> = ({ ok: true } & T) | { ok: false; message: string };

function readDraft(key: string): RepeatNightDraft | null {
  try {
    const draft = JSON.parse(safeStorageGet(safeSessionStorage(), key) ?? "null") as RepeatNightDraft | null;
    return draft && typeof draft.pub?.venueId === "string" && typeof draft.pub.name === "string"
      && (draft.planId === null || isPlanId(draft.planId))
      && (draft.more === undefined || (Array.isArray(draft.more) && draft.more.every(stop =>
        typeof stop?.venueId === "string" && typeof stop.name === "string")))
      && Date.parse(draft.startTime) > Date.now() ? draft : null;
  } catch {
    return null;
  }
}

export function useRepeatNightPlan(userId: string, sourceId: string, initial: Pick<RepeatNightDraft, "pub" | "more" | "startTime">) {
  const storageKey = `pubmax-repeat-night:${userId}:${sourceId}`;
  const [draft, setDraft] = useState<RepeatNightDraft>(
    () => {
      const previous = readDraft(storageKey);
      if (previous && previous.planId !== sourceId && (previous.more ?? []).length === initial.more.length) return { ...previous, more: previous.more ?? [] };
      return { ...initial, planId: null, shared: false, request: null };
    },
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
  const invite = useCallback(async (planBody: Record<string, unknown>): Promise<Result<{ url: string; token: string; night: PlanState }>> => {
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
        if (!response.ok || !isPlanId(id) || id === sourceId) return { ok: false, message: errorMessageFrom(created, FAILED) };
        if (typeof created?.memberToken === "string") {
          writePlanCapability(id, { token: created.memberToken, collaborationAuthorized: true, role: "host" });
        }
        planId = id;
        save({ planId, request: null });
      }
      await restorePlanCapability(planId);
      const { pub, more, startTime } = held.current;
      const read = await refreshRepeatInvite(planId, { venueIds: [pub, ...more].map(stop => stop.venueId), startTime });
      const url = signal.aborted ? null : planInviteShareUrl(read?.token, window.location.href);
      return url && read ? { ok: true, url, ...read } : { ok: false, message: offlineOrMessage("Check the latest time and stops on your new Plan.") };
    } catch {
      return { ok: false, message: offlineOrMessage(FAILED) };
    }
  }, [save, sourceId]);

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
      const read = await fetchPlanSeat(`/api/plans/${planId}`, { cache: "no-store" });
      const current = await read.json().catch(() => null) as PlanState | null;
      if (signal.aborted || !read.ok || !current?.plan || !Array.isArray(current.stops)) return { ok: false, message: offlineOrMessage(NOT_SAVED) };
      const previous = [held.current.pub, ...held.current.more];
      // The host has built this night up on its own page. Changing it here could drop their work.
      if (current.stops.length !== previous.length || current.stops.some((stop, index) => stop.venueId !== previous[index]?.venueId)
          || Date.parse(current.plan.startTime) !== Date.parse(held.current.startTime)) {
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
          ...(next.pub ? { stops: [next.pub, ...next.more ?? held.current.more].map(({ venueId, name }) => ({ venueId, venueName: name })) } : {}),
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

  return { draft, invite, change, markShared: useCallback(() => save({ shared: true }), [save]) };
}
