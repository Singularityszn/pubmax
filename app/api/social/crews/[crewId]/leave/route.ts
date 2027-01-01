import { crewMembershipWrite } from "@/lib/crewMembershipWrite.server";
import { socialCrewMutation } from "@/lib/socialCrewHttp";
import { createSocialCrewStore } from "@/lib/socialCrewStore";

const store = createSocialCrewStore();

export const POST = crewMembershipWrite(["crewId"], "empty", ({ actor, params: { crewId }, idempotencyKey }) =>
  socialCrewMutation(() => store.leave(actor, { crewId, idempotencyKey })),
);
