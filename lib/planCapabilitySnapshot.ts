import type { PlanMemberRole } from "@/lib/plan";

// The read side of a Plan's in-memory member capability. The root shell's Plan
// navigation reads it on every route, so it stays a leaf: the requests that
// restore and write a capability live in lib/planSessionCapability.ts.

export type VolatileCapability = { token: string; collaborationAuthorized: boolean; role: PlanMemberRole | null };

/** Bearer capabilities by Plan, memory only. lib/planSessionCapability.ts owns every write. */
export const volatilePlanCapabilities = new Map<string, VolatileCapability>();

export function planCapabilityEvent(planId: string): string {
  return `pubmax-plan-member-change:${planId}`;
}

export function readPlanCapabilitySnapshot(planId: string): string {
  const fallback = volatilePlanCapabilities.get(planId);
  return fallback ? `${fallback.token}|${fallback.collaborationAuthorized ? "1" : "0"}|${fallback.role ?? ""}` : "|0|";
}

export function parsePlanCapabilitySnapshot(snapshot: string): VolatileCapability {
  const [token = "", authorized = "0", rawRole = ""] = snapshot.split("|");
  return {
    token,
    collaborationAuthorized: authorized === "1",
    role: rawRole === "host" || rawRole === "guest" ? rawRole : null,
  };
}
