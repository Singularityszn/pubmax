import "server-only";

import { emitNotification } from "@/lib/notificationsStore";
import { planCrewUserIds, planHostUserId } from "@/lib/planCrewIdentity";
import { isProfileTombstoned, profileStore, type ProfileRecord } from "@/lib/profileStore";
import { fireAndForgetPush, sendPlanAlert } from "@/lib/pushSender";
import { socialMemoryBlocked } from "@/lib/socialBlockMemory";
import { socialRelationshipBetweenProfiles } from "@/lib/socialRelationships.server";
import { isSupabaseConfigured } from "@/lib/supabase";

export function isPlanAlertAccount(profile: ProfileRecord | null): profile is ProfileRecord & { userId: string } {
  return Boolean(profile?.userId && !isProfileTombstoned(profile));
}

export async function planAlertAllowed(actor: ProfileRecord, recipient: ProfileRecord): Promise<boolean> {
  if (actor.userId === recipient.userId || actor.id === recipient.id) return false;
  if (!isSupabaseConfigured()) return !socialMemoryBlocked(actor.id, recipient.id);
  const relationship = await socialRelationshipBetweenProfiles(actor.id, recipient.id);
  return relationship === "mutual" || relationship === "not_mutual";
}

export function deferPlanEditNotice(planId: string): void {
  fireAndForgetPush(async () => {
    const [hostId, seats] = await Promise.all([planHostUserId(planId), planCrewUserIds(planId)]);
    if (!hostId || !seats.ok) return;
    const profiles = profileStore();
    const host = await profiles.getByUserId(hostId);
    if (!isPlanAlertAccount(host)) return;

    const userIds = [...new Set(seats.value.map(({ userId }) => userId))].filter((id) => id !== hostId);
    const deliveries = await Promise.allSettled(userIds.map(async (userId) => {
      const recipient = await profiles.getByUserId(userId);
      if (!isPlanAlertAccount(recipient) || !await planAlertAllowed(host, recipient)) return null;
      await emitNotification({
        recipientHandle: recipient.handle,
        actorHandle: host.handle,
        kind: "plan_updated",
        subjectRef: planId,
      });
      return userId;
    }));
    const recipients = deliveries.flatMap((result) => result.status === "fulfilled" && result.value ? [result.value] : []);
    if (!recipients.length) return;

    await sendPlanAlert(recipients, {
      title: "Plan updated",
      body: "Open the Plan to see what changed.",
      threadId: `plan:${planId}`,
      data: { kind: "plan_update", url: `/plan/${encodeURIComponent(planId)}` },
    }, planId);
  });
}
