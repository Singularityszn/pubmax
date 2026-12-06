import "server-only";

import type { RsvpStatus } from "@/lib/planInvite";
import { planHostUserId } from "@/lib/planCrewIdentity";
import { planStateResult } from "@/lib/planStore";
import { fireAndForgetPush, notifyHostRsvpPush } from "@/lib/pushSender";

export function deferPlanRsvpNotice(planId: string, status: RsvpStatus): void {
  if (status !== "going") return;
  fireAndForgetPush(async () => {
    const hostUserId = await planHostUserId(planId);
    if (!hostUserId) return;
    const state = await planStateResult(planId);
    const planName = state.ok && state.plan ? state.plan.plan.title : "Your crawl";
    await notifyHostRsvpPush(hostUserId, `plan:${planId}`, `/plan/${planId}`, planName);
  });
}
