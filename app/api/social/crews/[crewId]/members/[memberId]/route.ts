import { crewMembershipWrite } from "@/lib/crewMembershipWrite.server";
import { socialCrewExactKeys, socialCrewInvalidResponse, socialCrewMutation } from "@/lib/socialCrewHttp";
import { createSocialCrewStore } from "@/lib/socialCrewStore";

const store = createSocialCrewStore();

export const PATCH = crewMembershipWrite(["crewId", "memberId"], "json", ({
  actor, body, params: { crewId, memberId }, idempotencyKey,
}) => {
  const { action, role } = body;
  if (action === "transfer_owner" && socialCrewExactKeys(body, ["action"])) {
    return socialCrewMutation(() => store.transferOwner(actor, { crewId, memberId, idempotencyKey }));
  }
  if (action === "set_role" && (role === "cohost" || role === "member") && socialCrewExactKeys(body, ["action", "role"])) {
    return socialCrewMutation(() => store.setRole(actor, { crewId, memberId, role, idempotencyKey }));
  }
  return socialCrewInvalidResponse();
});

export const DELETE = crewMembershipWrite(["crewId", "memberId"], "empty", ({
  actor, params: { crewId, memberId }, idempotencyKey,
}) => socialCrewMutation(() => store.removeMember(actor, { crewId, memberId, idempotencyKey })));
