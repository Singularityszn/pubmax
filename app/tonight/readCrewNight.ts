import { planMeetingStop } from "@/lib/planStopsAhead";
import { parseCrewRead } from "@/lib/socialCrewsUi";
import type { CrewInvitationInboxItem } from "@/lib/socialCrew";
import type { VibesNight } from "@/lib/vibes";

export function readCrewNight(body: unknown, crewId: string, past: boolean, now: number, invitation?: CrewInvitationInboxItem): VibesNight | null {
  const crew = parseCrewRead(body);
  if (!crew) throw new Error("Could not read this night");
  if ((crew.phase === "ended" || Date.parse(crew.startsAt) < now - 12 * 3_600_000) !== past) return null;
  if (crew.kind === "preview") return invitation && crew.canDecideInvitation ? {
    id: crewId, crewId, invitationId: invitation.invitationId,
    title: crew.title, startsAt: crew.startsAt, status: "invited", host: invitation.hostHandle,
    venueId: crew.stopVenueId ?? null, venueName: crew.stopVenueName ?? null, venueClosure: crew.meetingPubClosure,
    coverUrl: null, inviteToken: null, mates: [],
  } : null;
  const first = planMeetingStop(crew.plan, crew.plan.stops);
  return {
    id: crew.plan.plan.id, crewId, title: crew.title, startsAt: crew.startsAt,
    status: crew.viewer.role === "owner" ? "hosting" : "going", host: crew.owner.handle,
    venueId: first?.venueId ?? null, venueName: first?.venueName ?? null,
    coverUrl: null, inviteToken: null, mates: crew.members.filter((member) => member.role !== "owner").map((member) => member.handle),
  };
}
