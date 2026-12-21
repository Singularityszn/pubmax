import "server-only";

import { planCrewUserIds } from "@/lib/planCrewIdentity";
import { planInviteToken } from "@/lib/planStore";

export async function ownPlanInviteToken(id: string, accountUserId: string): Promise<string | null> {
  try {
    const seats = await planCrewUserIds(id);
    if (!seats.ok || !seats.value.some((seat) => seat.userId === accountUserId)) return null;
  } catch {
    return null;
  }
  const lookup = await planInviteToken(id);
  return lookup.ok ? lookup.inviteToken : null;
}
