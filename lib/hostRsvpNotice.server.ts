import "server-only";

import type { RsvpStatus } from "@/lib/planInvite";
import { planHostUserId } from "@/lib/planCrewIdentity";
import { emitNotification } from "@/lib/notificationsStore";
import { isProfileTombstoned, profileStore } from "@/lib/profileStore";
import { fireAndForgetPush, notifyHostRsvpPush } from "@/lib/pushSender";

export function deferPlanRsvpNotice(planId: string, status: RsvpStatus, guestName: string, previousStatus: RsvpStatus | null): void {
  if (status !== "going" && previousStatus !== "going") return;
  fireAndForgetPush(async () => {
    const hostUserId = await planHostUserId(planId);
    if (!hostUserId) return;
    await Promise.all([
      notifyHostRsvpPush(hostUserId, `plan:${planId}`, `/plan/${planId}`),
      (async () => {
        const host = await profileStore().getByUserId(hostUserId);
        if (!host || isProfileTombstoned(host)) return;
        await emitNotification({
          recipientHandle: host.handle,
          actorHandle: "",
          kind: "rsvp_going",
          subjectRef: `plan:${planId}`,
          subjectLabel: guestName,
        });
      })(),
    ]);
  });
}
