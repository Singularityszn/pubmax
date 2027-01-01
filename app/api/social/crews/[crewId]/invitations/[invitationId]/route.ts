import { crewMembershipWrite } from "@/lib/crewMembershipWrite.server";
import { socialCrewExactKeys, socialCrewInvalidResponse, socialCrewMutation } from "@/lib/socialCrewHttp";
import { createSocialCrewStore } from "@/lib/socialCrewStore";

const store = createSocialCrewStore();

export const PATCH = crewMembershipWrite(["crewId", "invitationId"], "json", ({
  actor, body, params: { crewId, invitationId }, idempotencyKey,
}) => {
  const { action } = body;
  if (!socialCrewExactKeys(body, ["action"]) || (action !== "accept" && action !== "decline")) {
    return socialCrewInvalidResponse();
  }
  return socialCrewMutation(() => store.acceptInvitation(actor, { crewId, invitationId, action, idempotencyKey }));
});

export const DELETE = crewMembershipWrite(["crewId", "invitationId"], "empty", ({
  actor, params: { crewId, invitationId }, idempotencyKey,
}) => socialCrewMutation(() => store.revokeInvitation(actor, { crewId, invitationId, idempotencyKey })));
