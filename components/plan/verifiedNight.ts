import { analyticsCollectionAllowed, analyticsConsentDecision } from "@/lib/analytics";
import { isPlanId } from "@/lib/planId";
import { readInvitationChats } from "@/components/plan/PlanInvitationChats";
import { CREW_NIGHT_MIN_PARTICIPANTS } from "@/lib/crew";
import { planRouteReady, type PlanState, type PlanCompletionDTO } from "@/lib/plan";
import { fetchPlanSeat, parsePlanCapabilitySnapshot, readPlanCapabilitySnapshot, restorePlanCapability } from "@/lib/planSessionCapability";
import { discardBody } from "@/lib/responseBody";

export const groupHistoryAllowed = () => analyticsConsentDecision() === "granted" && analyticsCollectionAllowed();

export async function verifiedNight(id: string, groupId: string, handle: string, signal: AbortSignal, source: "chat" | "this-device") {
  if (!isPlanId(id) || !groupHistoryAllowed() || signal.aborted) return null;
  const chats = await readInvitationChats(id, handle, signal);
  if (chats.length !== 1 || chats[0]?.id !== groupId || signal.aborted) return null;
  if (source === "chat") await restorePlanCapability(id);
  if (signal.aborted || !groupHistoryAllowed()) return null;
  const seat = parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(id)).token;
  const read = async (suffix: string) => {
    const response = await fetchPlanSeat(`/api/plans/${id}${suffix}`, { cache: "no-store", signal }, { seat });
    if (!response.ok) {
      discardBody(response);
      throw new Error("Plan unavailable");
    }
    return response.json();
  };
  const night: PlanState = await read("");
  if (night?.plan?.id !== id || !Array.isArray(night.crew) || !Array.isArray(night.stops)) return null;
  const { plan, crew, stops } = night;
  const accepted = planRouteReady(plan, stops.length);
  const committed = crew.length >= CREW_NIGHT_MIN_PARTICIPANTS;
  if (plan.status === "completed" && committed && !accepted) return null;
  const completion: PlanCompletionDTO | null = plan.status === "completed" ? (await read("/complete")).completion : null;
  if (plan.status === "completed" && (!completion?.qualifyingArrival || completion.planId !== id)) return null;
  const position = completion?.qualifyingArrival?.stopPosition;
  const arrival = typeof position === "number" && Array.isArray(completion?.routeSnapshot)
    ? completion.routeSnapshot.find(stop => stop.position === position) ?? null
    : null;
  return { id, groupId, arrival, accepted, committed, completed: !!completion, consented: groupHistoryAllowed(), startedAt: Date.parse(plan.startTime) };
}
