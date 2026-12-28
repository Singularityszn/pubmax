import type { PlanInviteGuest } from "@/lib/planInvite";

type NightItem = { title: string; startsAt: string };
export type ListingPlanReply = NightItem & { id: string; status: PlanInviteGuest["status"] };
export type ListingCrew = NightItem & { crewId: string } & (
  | { status: "available" | "pending" | "declined" | "full" }
  | { status: "invited"; invitationId: string }
  | { status: "member" | "hosting"; arrival?: "here" | "open" | "closed" }
);

export type ListingNight = {
  plans: ListingPlanReply[] | null;
  crews: ListingCrew[] | null;
};
