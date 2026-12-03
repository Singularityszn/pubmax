import "server-only";

import type { RsvpStatus } from "@/lib/planInvite";
import { planHostUserId } from "@/lib/planCrewIdentity";
import { fireAndForgetPush, notifyHostRsvpPush } from "@/lib/pushSender";

export function deferPlanRsvpNotice(planId: string, status: RsvpStatus): void {
  if (status !== "going") return;
  fireAndForgetPush(async () => {
    const hostUserId = await planHostUserId(planId);
    if (hostUserId) await notifyHostRsvpPush(hostUserId, `plan:${planId}`, `/plan/${planId}`);
  });
}
