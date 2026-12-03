import "server-only";

import { isLimited, reserveRateLimit } from "@/lib/pintDrops";
import { planHostUserIdResult } from "@/lib/planCrewIdentity";
import { isProfileTombstoned, profileStore, type ProfileRecord } from "@/lib/profileStore";
import { fireAndForgetPush, notifyPlanUpdate } from "@/lib/pushSender";
import { socialMemoryBlocked, socialMemoryMutes } from "@/lib/socialBlockMemory";
import { socialRelationshipBetweenProfiles } from "@/lib/socialRelationships.server";
import { isSupabaseConfigured, requireSupabaseAdmin } from "@/lib/supabase";

const ALERT_PUSH_WINDOW_MS = 5 * 60_000;
const PLAN_EDIT_PUSH_WINDOW_MS = 4 * 60_000;

type PlanStartMove = { from: string; to: string };

export function isPlanAlertAccount(profile: ProfileRecord | null): profile is ProfileRecord & { userId: string } {
  return Boolean(profile?.userId && !isProfileTombstoned(profile));
}

async function recipientMutes(recipient: ProfileRecord, actor: ProfileRecord): Promise<boolean> {
  const { data, error } = await requireSupabaseAdmin()
    .from("social_mutes")
    .select("muted_profile_id")
    .eq("muter_profile_id", recipient.id)
    .eq("muted_profile_id", actor.id)
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data !== null;
}

export async function planAlertAllowed(actor: ProfileRecord, recipient: ProfileRecord): Promise<boolean> {
  if (actor.userId === recipient.userId || actor.id === recipient.id) return false;
  if (!isSupabaseConfigured()) {
    return !socialMemoryBlocked(actor.id, recipient.id) && !socialMemoryMutes(recipient.id, actor.id);
  }
  const [relationship, muted] = await Promise.all([
    socialRelationshipBetweenProfiles(actor.id, recipient.id),
    recipientMutes(recipient, actor).catch(() => true),
  ]);
  return !muted && (relationship === "mutual" || relationship === "not_mutual");
}

export async function alertPushLimited(key: string, windowMs = ALERT_PUSH_WINDOW_MS): Promise<boolean> {
  return isLimited(key, key, 1, windowMs, { failClosed: true });
}

async function sendPlanEditNotice(planId: string): Promise<void> {
  const host = await planHostUserIdResult(planId);
  if (!host.ok) return;
  const profiles = profileStore();
  const hostProfile = host.userId ? await profiles.getByUserId(host.userId) : null;

  await notifyPlanUpdate(
    { planId, reason: "start_changed", title: "Plan updated", body: "The start changed." },
    async (userIds) => {
      const allowed = await Promise.all([...new Set(userIds)].map(async (userId) => {
        if (userId === host.userId) return null;
        const recipient = await profiles.getByUserId(userId);
        if (!hostProfile || !recipient) return userId;
        return isPlanAlertAccount(hostProfile) && isPlanAlertAccount(recipient)
          && await planAlertAllowed(hostProfile, recipient) ? userId : null;
      }));
      return allowed.filter((userId): userId is string => userId !== null);
    },
  );
}

async function revertsAlertedMove(startKey: string): Promise<boolean> {
  const probe = await reserveRateLimit(startKey, 1, PLAN_EDIT_PUSH_WINDOW_MS);
  if (!probe) return true;
  await probe.release();
  return false;
}

export function deferPlanEditNotice(planId: string, move?: PlanStartMove): void {
  fireAndForgetPush(async () => {
    const key = `plan-edit-push:${planId}`;
    if (!await alertPushLimited(key, PLAN_EDIT_PUSH_WINDOW_MS)) {
      if (move) await alertPushLimited(`${key}:start:${move.from}`, PLAN_EDIT_PUSH_WINDOW_MS);
      return sendPlanEditNotice(planId);
    }
    if (move && await revertsAlertedMove(`${key}:start:${move.to}`)
      && !await alertPushLimited(`${key}:revert`, PLAN_EDIT_PUSH_WINDOW_MS)) {
      return sendPlanEditNotice(planId);
    }
    if (await alertPushLimited(`${key}:trailing`, PLAN_EDIT_PUSH_WINDOW_MS)) return;
    await new Promise((resolve) => setTimeout(resolve, PLAN_EDIT_PUSH_WINDOW_MS));
    await alertPushLimited(key, PLAN_EDIT_PUSH_WINDOW_MS);
    return sendPlanEditNotice(planId);
  });
}
