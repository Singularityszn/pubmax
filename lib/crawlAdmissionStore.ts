import "server-only";

import { parseOpenCrawlTags, type OpenCrawlTag } from "@/lib/openCrawlTags";
import { hashPlanMemberToken } from "@/lib/planStore";
import { PLANNED_NIGHT_STATUSES, type PlannedNightStatus } from "@/lib/plan";
import { parseCrawlAdmissionSettings, socialCrewPhase, type CrawlAdmissionSettings, type SocialCrewMutationResult, type SocialCrewPreviewDTO } from "@/lib/socialCrew";
import { SocialCrewStoreError } from "@/lib/socialCrewStoreError";
import { isCrewId } from "@/lib/socialCrewsUi";
import type { SocialPostActor } from "@/lib/socialPostStore";

export type CrawlAccessInput = { share?: string; invitationId?: string };
type CrawlAdmission = CrawlAdmissionSettings & Required<Pick<SocialCrewPreviewDTO,
  "title" | "phase" | "startsAt" | "hostHandle" | "joinRequestState" | "stopVenueId" | "stopVenueName">>;
type OpenWithPlanInput = {
  tags?: OpenCrawlTag[];
  newFacesWelcome?: boolean;
  idempotencyKey: string;
  planId: string;
  hostCapability: string;
  capacity: number;
  meetingVenueId: string;
  description: string;
};
type SettingsInput = Omit<CrawlAdmissionSettings, "shareToken"> & {
  crewId: string;
  expectedAuthorityRevision: number;
  idempotencyKey: string;
};

function unavailable(): never {
  throw new SocialCrewStoreError("UNAVAILABLE", 503, "Social Crew is unavailable right now.");
}

export function createCrawlAdmissionStore(
  snapshot: (name: "read_crawl_admission" | "filter_open_crawl_ids", input: Record<string, unknown>) => Promise<unknown>,
  write: (name: "update_crawl_admission_atomic" | "open_social_crew_with_plan_atomic", actor: SocialPostActor, operation: string, key: string,
    input: Record<string, unknown>) => Promise<SocialCrewMutationResult>,
) {
  return {
    openWithPlan(actor: SocialPostActor, input: OpenWithPlanInput) {
      if (
        !parseOpenCrawlTags(input.tags ?? []) ||
        (input.newFacesWelcome !== undefined && typeof input.newFacesWelcome !== "boolean") ||
        !isCrewId(input.planId) ||
        typeof input.hostCapability !== "string" ||
        !input.hostCapability.trim() ||
        !Number.isInteger(input.capacity) ||
        typeof input.meetingVenueId !== "string" ||
        !input.meetingVenueId.trim() ||
        typeof input.description !== "string" ||
        !input.description.trim()
      ) {
        return Promise.reject(new SocialCrewStoreError("INVALID", 400, "Social Crew request is not valid."));
      }
      return write("open_social_crew_with_plan_atomic", actor, "open-crawl", input.idempotencyKey, {
        p_plan_id: input.planId,
        p_host_token_hash: hashPlanMemberToken(input.hostCapability.trim()),
        p_capacity: input.capacity,
        p_meeting_venue_id: input.meetingVenueId.trim(),
        p_description: input.description.trim(),
        ...((input.tags?.length || input.newFacesWelcome) ? {
          p_tags: input.tags ?? [],
          p_new_faces_welcome: input.newFacesWelcome === true,
        } : {}),
      });
    },

    async readAdmission(crewId: string, actor: SocialPostActor | null, input?: CrawlAccessInput): Promise<CrawlAdmission | null | undefined> {
      if (!isCrewId(crewId)) throw new SocialCrewStoreError("NOT_FOUND", 404, "Social Crew not found.");
      let result: unknown;
      try {
        result = await snapshot("read_crawl_admission", {
          p_crew_id: crewId,
          p_actor_account_id: actor?.accountId ?? null,
          p_share: input?.share ?? null,
          p_invitation_id: input?.invitationId ?? null,
        });
      } catch {
        return unavailable();
      }
      if (result == null) return result;
      const admission = parseCrawlAdmissionSettings(result);
      const fields = result as Record<string, unknown>;
      const { status, title, hostHandle, startsAt, joinRequestState, meetingVenueId, meetingVenueName } = fields;
      if (!admission || !PLANNED_NIGHT_STATUSES.includes(status as PlannedNightStatus) ||
        typeof title !== "string" || typeof hostHandle !== "string" ||
        typeof startsAt !== "string" || !Number.isFinite(Date.parse(startsAt)) ||
        (joinRequestState !== "none" && joinRequestState !== "pending" && joinRequestState !== "declined") ||
        (meetingVenueId !== null && typeof meetingVenueId !== "string") ||
        (meetingVenueName !== null && typeof meetingVenueName !== "string")) return unavailable();
      return {
        ...admission, title, hostHandle, startsAt, joinRequestState,
        phase: socialCrewPhase(status as PlannedNightStatus),
        stopVenueId: meetingVenueId, stopVenueName: meetingVenueName,
      };
    },

    updateAdmission(actor: SocialPostActor, input: SettingsInput) {
      return write("update_crawl_admission_atomic", actor, "admission-settings", input.idempotencyKey, {
        p_crew_id: input.crewId,
        p_accepts_requests: input.acceptsRequests,
        p_capacity: input.capacity,
        p_expected_authority_revision: input.expectedAuthorityRevision,
      });
    },

    async filterOpenCrawls(actor: SocialPostActor, crewIds: string[]) {
      if (!crewIds.length) return new Set();
      const result = await snapshot("filter_open_crawl_ids", {
        p_actor_account_id: actor.accountId,
        p_crew_ids: crewIds,
      });
      if (!Array.isArray(result) || !result.every(isCrewId)) return unavailable();
      return new Set(result);
    },
  };
}
