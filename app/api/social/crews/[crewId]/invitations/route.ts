import { deferCrewInvitationPush } from "@/lib/crewJoinNotice.server";
import { crewMembershipWrite } from "@/lib/crewMembershipWrite.server";
import { isSocialCrewId, socialCrewExactKeys, socialCrewInvalidResponse, socialCrewMutation } from "@/lib/socialCrewHttp";
import { createSocialCrewStore } from "@/lib/socialCrewStore";

const store = createSocialCrewStore();

export const POST = crewMembershipWrite(["crewId"], "json", ({
  actor, body, params: { crewId }, idempotencyKey,
}) => {
  const { targetProfileId } = body;
  if (!socialCrewExactKeys(body, ["targetProfileId"]) || !isSocialCrewId(targetProfileId)) return socialCrewInvalidResponse();

  return socialCrewMutation(async () => {
    const result = await store.invite(actor, { crewId, targetProfileId, idempotencyKey });
    if (result.code === "invited" && result.invitationId) {
      deferCrewInvitationPush(actor.profileId, targetProfileId, crewId, result.invitationId);
    }
    return result;
  }, 201);
});
