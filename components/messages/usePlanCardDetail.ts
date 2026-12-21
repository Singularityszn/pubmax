"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { messagePlanDetail, type MessagePlanDetail } from "@/lib/messagePlanDetail";
import { readSupabaseSessionSignal, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { fetchPlanSeat, restorePlanCapability } from "@/lib/planSessionCapability";
import { discardBody } from "@/lib/responseBody";

/**
 * The reader's own read of the plan. Null until it lands, and when it is not a
 * member's. A signed-in member's capability is restored first, so a second
 * device reads what the first one does. A new `reread` value reads the plan
 * again, so a joiner or a changed stop shows without a reload. `leaveOut` is
 * one name per line.
 */
export function usePlanCardDetail(planId: string | null, leaveOut: string, reread: unknown = null): MessagePlanDetail | null {
  const viewer = useSyncExternalStore(subscribeProviderIdentityRevision, readSupabaseSessionSignal, readSupabaseSessionSignal);
  const [read, setRead] = useState<{ viewer: AbortSignal; planId: string; detail: MessagePlanDetail | null } | null>(null);
  useEffect(() => {
    if (!planId) return;
    const controller = new AbortController();
    void (async () => {
      await restorePlanCapability(planId).catch(() => null);
      if (controller.signal.aborted || viewer.aborted) return;
      const response = await fetchPlanSeat(`/api/plans/${encodeURIComponent(planId)}`, { cache: "no-store", signal: controller.signal });
      if (!response.ok) {
        discardBody(response);
        return;
      }
      const detail = messagePlanDetail(await response.json(), leaveOut.split("\n"));
      if (!controller.signal.aborted) setRead({ viewer, planId, detail });
    })().catch(() => undefined);
    return () => controller.abort();
  }, [planId, leaveOut, reread, viewer]);
  return read?.viewer === viewer && read.planId === planId ? read.detail : null;
}
