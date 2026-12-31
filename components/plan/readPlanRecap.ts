import type { KeptNight } from "@/lib/planKeptNight.server";
import type { PendingPlanRecap } from "@/lib/planRecap";
import type { RecapNight } from "@/lib/recapNight";
import type { RecapView } from "@/lib/recapView";
import { fetchPlanSeat } from "@/lib/planSessionCapability";
import { discardBody } from "@/lib/responseBody";

type MemberRecap =
  | { visibility: "member"; completed: false; stopCount: number }
  | { visibility: "member"; completed: true; stopCount: number; view: RecapView; night: RecapNight; blank: PendingPlanRecap; kept: KeptNight | null; pintUnread?: true };

type RecapResponse = { visibility: "preview" } | MemberRecap;

export type RecapRead = { kind: "preview" } | { kind: "missing" } | { kind: "unavailable" } | { kind: "member"; recap: MemberRecap };

/** Only use a completed recap for the requested plan and the current seat. */
export async function readPlanRecap(planId: string, signal: AbortSignal): Promise<RecapRead> {
  try {
    const response = await fetchPlanSeat(`/api/plans/${planId}/recap`, { cache: "no-store", signal });
    if (!response.ok) {
      discardBody(response);
      if (response.status === 401 || response.status === 403) return { kind: "preview" };
      return { kind: response.status === 404 ? "missing" : "unavailable" };
    }
    const recap = await response.json() as RecapResponse;
    if (recap.visibility === "preview") return { kind: "preview" };
    if (recap.visibility === "member" && (recap.completed === false || (recap.completed === true && recap.blank?.planId === planId))) {
      return { kind: "member", recap };
    }
  } catch {
    return { kind: "unavailable" };
  }
  return { kind: "unavailable" };
}
