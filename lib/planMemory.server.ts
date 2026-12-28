import "server-only";

import type { CrewMemberDTO } from "@/lib/crew";
import type { NightContext } from "@/lib/nightPlanning";
import type { CrawlEnding, PlanActionDTO, PlanCompletionDTO, PlanDTO, PlanStopDTO } from "@/lib/plan";
import type { PlanShortlist } from "@/lib/planShortlist";

export type TimeVote = {
  invite: string;
  expires: number;
  startTime: number;
  revision: number;
} & (
  | { kind: "open"; starts: string[]; votes: Map<string, number> }
  | { kind: "saving" | "confirmed" }
);

export type MemoryMember = CrewMemberDTO & {
  tokenHash: string;
  collaborationAuthorized: boolean;
  /** Auth user stamped when a signed-in claimed account creates/joins (WP7). */
  userId?: string;
};
export type StoredCompletion = PlanCompletionDTO & { actorMemberId: string };
export type MemoryPlan = {
  plan: PlanDTO;
  stops: PlanStopDTO[];
  crew: MemoryMember[];
  context: NightContext | null;
  actions: PlanActionDTO[];
  ending: CrawlEnding | null;
  completion: StoredCompletion | null;
  inviteToken: string;
  shortlist?: PlanShortlist & { organiserId: string };
  /** Host auth user when create stamped a signed-in account (WP7). */
  ownerUserId?: string;
};
type PlanMemoryState = {
  plans: Map<string, MemoryPlan>;
  timePolls: Map<string, TimeVote>;
  sequence: number;
  createRequests: Map<string, { requestHash: string; planId: string }>;
  joinRequests: Map<
    string,
    { requestHash: string; memberId: string; origin?: "plan" | "invite_rsvp" }
  >;
  actionRequests: Map<string, { requestHash: string; actionId: string }>;
  /** invite_token -> plan id, the memory-store mirror of plans.invite_token. */
  inviteTokens: Map<string, string>;
};
const planMemoryGlobal = globalThis as typeof globalThis & {
  __pubmaxPlanMemory?: PlanMemoryState;
};
export const planMemory = planMemoryGlobal.__pubmaxPlanMemory ??= {
  plans: new Map<string, MemoryPlan>(),
  timePolls: new Map<string, TimeVote>(),
  sequence: 0,
  createRequests: new Map(),
  joinRequests: new Map(),
  actionRequests: new Map(),
  inviteTokens: new Map(),
};
planMemory.createRequests ??= new Map();
planMemory.joinRequests ??= new Map();
planMemory.actionRequests ??= new Map();
planMemory.inviteTokens ??= new Map();
export const memoryPlans = planMemory.plans;
export const memoryTimePolls = planMemory.timePolls ??= new Map();

export function currentMemoryTimeVote(id: string) {
  const poll = memoryTimePolls.get(id);
  if (!poll || poll.kind === "saving") return poll;
  const night = memoryPlans.get(id);
  if (!night || poll.expires <= Date.now() || poll.invite !== night.inviteToken
    || poll.revision !== (night.plan.routeRevision ?? 1) || poll.startTime !== Date.parse(night.plan.startTime)) {
    memoryTimePolls.delete(id);
    return;
  }
  return poll;
}
