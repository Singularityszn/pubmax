import "server-only";

import { createHash } from "node:crypto";

import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { messageNotificationSenderAllowed } from "@/lib/messageNotifications.server";
import { isLimited } from "@/lib/pintDrops";
import { planHostUserIdResult } from "@/lib/planCrewIdentity";
import { planStateResult } from "@/lib/planStore";
import { isProfileTombstoned, profileStore, type ProfileRecord } from "@/lib/profileStore";
import { fireAndForgetPush, notifyPlanUpdate } from "@/lib/pushSender";
import { pushTokenStore } from "@/lib/pushTokenStore";
import { formatWhatsOnTime } from "@/lib/whatsOnBadges";

const ALERT_PUSH_WINDOW_MS = 5 * 60_000;
const PLAN_EDIT_PUSH_LIMIT = 5;
const PLAN_EDIT_PUSH_WINDOW_MS = 60 * 60_000;

export function alertPersonName(profile: ProfileRecord): string {
  return profile.displayName || `@${profile.handle}`;
}

export async function alertPushLimited(key: string, limit = 1, windowMs = ALERT_PUSH_WINDOW_MS): Promise<boolean> {
  return isLimited(key, key, limit, windowMs, { failClosed: true });
}

async function sendPlanEditNotice(planId: string): Promise<void> {
  const [state, host] = await Promise.all([planStateResult(planId), planHostUserIdResult(planId)]);
  if (!state.ok || !state.plan || !host.ok) return;
  const start = state.plan.stops[0];
  if (!start || !formatWhatsOnTime(state.plan.plan.startTime)) return;
  const profiles = profileStore();
  const hostProfile = host.userId ? await profiles.getByUserId(host.userId) : null;
  // The lock screen names only the sender or the Plan. The new start shows in the app.
  const title = hostProfile && !isProfileTombstoned(hostProfile) ? alertPersonName(hostProfile) : state.plan.plan.title;
  const body = "Changed the start";
  const contentHash = createHash("sha256")
    .update(`${canonicalBundledVenueId(start.venueId)}\n${state.plan.plan.startTime}`)
    .digest("hex");
  if (!await pushTokenStore().claimPlanStartAlert(planId, contentHash, start.venueId, state.plan.plan.startTime)) return;
  let deliveryAttempted = false;
  try {
    await notifyPlanUpdate(
      { planId, reason: "start_changed", title, body, useCallerCopy: true },
      async (userIds) => {
        const allowed = await Promise.all([...new Set(userIds)].map(async (userId) => {
          if (userId === host.userId) return null;
          const recipient = await profiles.getByUserId(userId);
          if (!hostProfile || !recipient) return userId;
          return await messageNotificationSenderAllowed(hostProfile, recipient).catch(() => false) ? userId : null;
        }));
        return allowed.filter((userId): userId is string => userId !== null);
      },
      async () => {
        const current = await planStateResult(planId);
        const currentStart = current.ok && current.plan?.stops[0];
        const matches = Boolean(currentStart && current.ok && current.plan &&
          canonicalBundledVenueId(currentStart.venueId) === canonicalBundledVenueId(start.venueId) &&
          current.plan.plan.startTime === state.plan!.plan.startTime);
        if (!matches || await alertPushLimited(`plan-edit-push:${planId}`, PLAN_EDIT_PUSH_LIMIT, PLAN_EDIT_PUSH_WINDOW_MS)) return false;
        deliveryAttempted = true;
        return true;
      },
    );
  } finally {
    if (!deliveryAttempted) await pushTokenStore().releasePlanStartAlert(planId, contentHash);
  }
}

export function deferPlanEditNotice(planId: string): void {
  fireAndForgetPush(() => sendPlanEditNotice(planId));
}
