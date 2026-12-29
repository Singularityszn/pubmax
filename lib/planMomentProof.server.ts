import "server-only";

import { visitedPubsOfCompletion } from "@/lib/crewPlanVisits.server";
import type { NightMemory, NightMoment } from "@/lib/nightMemory";
import { recapMomentId } from "@/lib/nightMemoryFirstKeep.server";
import { PLAN_STOP_MAX } from "@/lib/plan";

type PlanMemory = Pick<NightMemory, "planCompletionId"> | null;

/**
 * The Moments that a finished Plan put in this Memory with no proven check-in.
 * They stay private: nothing may publish them or offer them as a visit. When the
 * Plan cannot be read, that is every Moment it put here. A Moment that a person
 * added, such as a photo tagged at one of these pubs, is never in the set.
 */
export async function unprovenPlanMoments(
  memoryId: string,
  memoryOrReader: PlanMemory | ((memoryId: string) => Promise<PlanMemory>),
  moments: readonly NightMoment[],
): Promise<Set<string>> {
  const planIds = new Set(Array.from({ length: PLAN_STOP_MAX }, (_, position) => recapMomentId(memoryId, position)));
  const planned = moments.filter((moment) => planIds.has(moment.id));
  if (!planned.length) return new Set();
  const memory = typeof memoryOrReader === "function" ? await memoryOrReader(memoryId) : memoryOrReader;
  const visited = memory?.planCompletionId ? await visitedPubsOfCompletion(memory.planCompletionId) : null;
  return new Set(planned.filter((moment) => !visited?.has(moment.venueId ?? "")).map((moment) => moment.id));
}
