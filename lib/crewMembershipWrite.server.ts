import "server-only";

import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import {
  isSocialCrewId, socialCrewActor, socialCrewBody, socialCrewEmptyBody,
  socialCrewIdempotencyKey, socialCrewInvalidResponse, socialCrewNotFoundResponse,
} from "@/lib/socialCrewHttp";
import type { SocialPostActor } from "@/lib/socialPostStore";

type PathIds = ["crewId"] | ["crewId", "invitationId" | "memberId" | "requestId"];
type Write<Ids extends PathIds> = {
  actor: SocialPostActor;
  params: Record<Ids[number], string>;
  idempotencyKey: string;
  body: Record<string, unknown>;
};

export function crewMembershipWrite<Ids extends PathIds>(
  ids: Ids,
  bodyKind: "json" | "empty",
  write: (input: Write<Ids>, request: Request) => Response | Promise<Response>,
) {
  return async (request: Request, context: { params: Promise<Write<Ids>["params"]> }) => {
    const authority = await socialCrewActor(await requireVerifiedSocialActor(request), true);
    if (!authority.ok) return authority.response;
    const idempotencyKey = socialCrewIdempotencyKey(request);
    if (!idempotencyKey) return socialCrewInvalidResponse();

    const params = await context.params;
    if (!ids.every((id: Ids[number]) => isSocialCrewId(params[id]))) return socialCrewNotFoundResponse();
    const empty = bodyKind === "empty";
    const input = await socialCrewBody(request, empty);
    if (!input.ok) return input.response;
    if (empty && !socialCrewEmptyBody(input.body)) return socialCrewInvalidResponse();
    return write({ actor: authority.actor, params, idempotencyKey, body: input.body }, request);
  };
}
