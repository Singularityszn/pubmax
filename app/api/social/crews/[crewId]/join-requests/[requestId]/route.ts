import { crewJoinAcceptedNotice, deferCrewJoinNotice } from "@/lib/crewJoinNotice.server";
import { crewMembershipWrite } from "@/lib/crewMembershipWrite.server";
import { siteOrigin } from "@/lib/siteUrl";
import { socialCrewExactKeys, socialCrewInvalidResponse, socialCrewMutation } from "@/lib/socialCrewHttp";
import { createSocialCrewStore } from "@/lib/socialCrewStore";

const store = createSocialCrewStore();

export const PATCH = crewMembershipWrite(["crewId", "requestId"], "json", ({
  actor, body, params: { crewId, requestId }, idempotencyKey,
}, request) => {
  const { decision } = body;
  if (!socialCrewExactKeys(body, ["decision"]) || (decision !== "accept" && decision !== "decline")) {
    return socialCrewInvalidResponse();
  }
  return socialCrewMutation(async () => {
    const result = await store.decideJoin(actor, { crewId, requestId, decision, idempotencyKey });
    const { memberId } = result;
    if (result.code === "accepted" && memberId) {
      deferCrewJoinNotice(
        () => crewJoinAcceptedNotice(() => store.read(crewId, actor), actor, crewId, memberId, requestId),
        siteOrigin(request.url) ?? new URL(request.url).origin,
      );
    }
    return result;
  });
});
