import "server-only";

import type { RsvpStatus } from "@/lib/planInvite";
import { planHostUserId } from "@/lib/planCrewIdentity";
import { emitNotification } from "@/lib/notificationsStore";
import { isProfileTombstoned, profileStore } from "@/lib/profileStore";
import { fireAndForgetPush, notifyHostRsvpPush } from "@/lib/pushSender";
import type { SocialPostActor } from "@/lib/socialPostStore";
import { admin } from "@/lib/storeBackend";

async function notifyHost(input: {
  hostUserId: string;
  subject: `plan:${string}` | `crew:${string}`;
  url: string;
  status: RsvpStatus;
  actorHandle?: string;
  guestName?: string;
  actorProfileId?: string;
}) {
  const host = await profileStore().getByUserId(input.hostUserId);
  if (!host || isProfileTombstoned(host) || host.handle === input.actorHandle) return;
  if (input.actorProfileId) {
    const { socialInteractionStore } = await import("@/lib/socialInteractionStore");
    const relationship = await socialInteractionStore().relationship(
      { accountId: input.hostUserId, profileId: host.id, handle: host.handle },
      input.actorProfileId,
    );
    if (relationship.blocked || relationship.muted) return;
  }

  await Promise.all([
    emitNotification({
      recipientHandle: host.handle,
      actorHandle: input.actorHandle ?? "",
      kind: `rsvp_${input.status}`,
      subjectRef: input.subject,
      subjectLabel: input.guestName,
    }),
    notifyHostRsvpPush(input.hostUserId, input.subject, input.url),
  ]);
}

export function deferPlanRsvpNotice(planId: string, status: RsvpStatus, guestName: string): void {
  fireAndForgetPush(async () => {
    const hostUserId = await planHostUserId(planId);
    if (!hostUserId) return;
    await notifyHost({
      hostUserId, subject: `plan:${planId}`, url: `/plan/${planId}`, status, guestName,
    });
  });
}

export function deferCrewRsvpNotice(
  crewId: string,
  actor: SocialPostActor,
  status: "going" | "declined",
): void {
  fireAndForgetPush(async () => {
    const { data, error } = await admin().from("social_crews")
      .select("private_social_accounts!social_crews_owner_account_id_fkey(supabase_user_id,ownership_state)")
      .eq("id", crewId)
      .maybeSingle();
    if (error) throw error;
    const owner = data?.private_social_accounts as { supabase_user_id?: string; ownership_state?: string } | null;
    if (owner?.ownership_state !== "active" || !owner.supabase_user_id) return;
    await notifyHost({
      hostUserId: owner.supabase_user_id, subject: `crew:${crewId}`, url: `/social/crews/${crewId}`,
      status, actorHandle: actor.handle, actorProfileId: actor.profileId,
    });
  });
}
