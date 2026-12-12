"use client";

import { useEffect, useState } from "react";
import type { PlanState } from "@/lib/plan";
import { isPlanPreviewProjection } from "@/lib/planPrivacy";
import { fetchPlanSeat, parsePlanCapabilitySnapshot, readPlanCapabilitySnapshot } from "@/lib/planSessionCapability";

export function useMemberPlanForShare(planId: string, token: string, owner: string): PlanState | null {
  const [read, setRead] = useState<{ key: string; plan: PlanState } | null>(null);
  const key = JSON.stringify([planId, token, owner]);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    void fetchPlanSeat(`/api/plans/${planId}`, { cache: "no-store", headers: { authorization: `Bearer ${token}` }, signal: controller.signal })
      .then(async response => response.ok ? response.json() : null)
      .then((body: PlanState | null) => {
        if (!controller.signal.aborted && parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(planId)).token === token
          && body && !isPlanPreviewProjection(body) && body.plan?.id === planId && Array.isArray(body.stops)) {
          setRead({ key, plan: body });
        }
      }).catch(() => undefined);
    return () => controller.abort();
  }, [planId, token, key]);
  return read?.key === key ? read.plan : null;
}
