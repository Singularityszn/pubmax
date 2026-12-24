// What a pub gives for visits. Its verified operator adds and removes from a
// closed list, so no free text reaches a guest unread.
//   POST   { venueId, kind, visits } -> 201 { reward }
//   DELETE { venueId, id }           -> 200 { ended }

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson } from "@/lib/boundedRequest.server";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { log } from "@/lib/log";
import { isPubRewardKind, PUB_REWARD_MAX_VISITS, PUB_REWARD_MIN_VISITS } from "@/lib/pubRewards";
import { pubRewardsStore } from "@/lib/pubRewardsStore";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

const REWARD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Body = Record<string, unknown>;

async function change(request: Request, act: (venueId: string, body: Body) => Promise<Response>): Promise<Response> {
  const caller = await businessCaller(request, "business-rewards", 20);
  if (!caller.ok) return caller.response;
  let body: Body;
  try {
    body = (await boundedJson(request, 1024) ?? {}) as Body;
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const pub = await operatedPub(caller.accountId, body.venueId);
  if (!pub.ok) return pub.response;
  try {
    return await act(pub.venueId, body);
  } catch (error) {
    log("error", "business.reward_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("That did not save. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}

export async function POST(request: Request): Promise<Response> {
  return change(request, async (venueId, { kind, visits }) => {
    if (!isPubRewardKind(kind) || typeof visits !== "number" || !Number.isInteger(visits)
      || visits < PUB_REWARD_MIN_VISITS || visits > PUB_REWARD_MAX_VISITS) {
      return publicApiError("Choose a reward and how many visits.", "INVALID_REQUEST", 400);
    }
    const reward = await pubRewardsStore().addReward(venueId, kind, visits);
    return reward
      ? jsonNoStore({ reward }, { status: 201 })
      : publicApiError("You already offer that, or your list is full.", "REWARD_LIST_FULL", 409);
  });
}

export async function DELETE(request: Request): Promise<Response> {
  return change(request, async (venueId, { id }) => typeof id === "string" && REWARD_ID.test(id)
    ? jsonNoStore({ ended: await pubRewardsStore().endReward(venueId, id) })
    : publicApiError("Choose a reward.", "INVALID_REQUEST", 400));
}
