import { crewJoinRequestNotice, deferCrewJoinNotice } from "@/lib/crewJoinNotice.server";
import { crewMembershipWrite } from "@/lib/crewMembershipWrite.server";
import { siteOrigin } from "@/lib/siteUrl";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { crawlAccessFromUrl, isSocialCrewId, socialCrewActor, socialCrewMutation, socialCrewNotFoundResponse } from "@/lib/socialCrewHttp";
import { createSocialCrewStore } from "@/lib/socialCrewStore";

type Context = RouteContext<"/api/social/crews/[crewId]/join-requests">;
const store = createSocialCrewStore();

export async function GET(request: Request, context: Context) {
  const authority = await socialCrewActor(await requireVerifiedSocialActor(request));
  if (!authority.ok) return authority.response;
  const { crewId } = await context.params;
  if (!isSocialCrewId(crewId)) return socialCrewNotFoundResponse();
  return socialCrewMutation(() => store.listJoinRequests(crewId, authority.actor));
}

export const POST = crewMembershipWrite(["crewId"], "empty", ({
  actor, params: { crewId }, idempotencyKey,
}, request) => {
  return socialCrewMutation(async () => {
    const invite = crawlAccessFromUrl(request);
    const result = await store.requestJoin(actor, { crewId, action: "request", idempotencyKey, ...invite });
    const { requestId } = result;
    if (result.code === "requested" && requestId) {
      deferCrewJoinNotice(
        () => crewJoinRequestNotice(async () => {
          const admission = await store.readAdmission(crewId, actor, invite);
          return admission === undefined ? store.readPublicPreview(crewId) : admission;
        }, actor, crewId, requestId),
        siteOrigin(request.url) ?? new URL(request.url).origin,
      );
    }
    return result;
  }, 201);
});

export const DELETE = crewMembershipWrite(["crewId"], "empty", ({
  actor, params: { crewId }, idempotencyKey,
}, request) => {
  return socialCrewMutation(() => store.requestJoin(actor, {
    crewId, action: "cancel", idempotencyKey, ...crawlAccessFromUrl(request),
  }));
});
