import "server-only";

import { planCrewUserIds } from "@/lib/planCrewIdentity";
import { planMemberCapability } from "@/lib/planMemberCapability";
import { checkPlanSeat, planRequestAccount } from "@/lib/planSeatAccount.server";
import { planInviteToken } from "@/lib/planStore";

type InviteReader = { request: Request } | { accountUserId: string };

/** A public invite capability belongs only to a reader with an active Plan seat. */
export async function ownPlanInviteToken(id: string, reader: InviteReader): Promise<string | null> {
  try {
    if ("request" in reader) {
      const seat = await checkPlanSeat(id, planMemberCapability(reader.request, undefined), planRequestAccount(reader.request));
      if (seat.status !== "seat") return null;
    } else {
      const seats = await planCrewUserIds(id);
      if (!seats.ok || !seats.value.some((seat) => seat.userId === reader.accountUserId)) return null;
    }
  } catch {
    return null;
  }
  const lookup = await planInviteToken(id);
  return lookup.ok ? lookup.inviteToken : null;
}
