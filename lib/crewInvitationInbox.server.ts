import "server-only";

import { isCrewId } from "@/lib/socialCrewsUi";
import type { CrewInvitationInboxItem } from "@/lib/socialCrew";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { getSupabaseAdmin } from "@/lib/supabase";

export async function readCrewInvitationInbox(
  userId: string,
  link?: { crewId: string; invitationId: string },
): Promise<CrewInvitationInboxItem[] | null> {
  const admin = getSupabaseAdmin();
  if (!admin) return [];
  const { data, error } = await admin.rpc("read_social_crew_pending_invitations", {
    p_viewer_user_id: userId,
    ...(link ? { p_crew_id: link.crewId, p_invitation_id: link.invitationId } : {}),
  });
  if (error || !Array.isArray(data)) return null;
  return data.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const { crewId, invitationId, title, hostHandle } = item;
    return isCrewId(crewId) && isCrewId(invitationId) &&
      typeof title === "string" && typeof hostHandle === "string"
      ? [{ crewId, invitationId, title, hostHandle }]
      : [];
  });
}

export async function readActivityCrewInvitations(request: Request, userId: string): Promise<CrewInvitationInboxItem[]> {
  const invitations = await readCrewInvitationInbox(userId);
  if (!invitations?.length) return [];
  const access = await requireVerifiedSocialActor(request);
  return access.ok && access.authUserId === userId ? invitations : [];
}
