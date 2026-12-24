// What a pub gives for visits, and the code a guest shows at its bar.
//   GET  ?venueId=              -> 200 { rewards, visits, waiting }
//   POST { venueId, rewardId? } -> 201 { code, expiresAt }
//
// A pub with no verified operator offers nothing, because nobody could confirm
// a visit. The account comes from the session. No location is asked for: a
// person behind the bar confirms the visit.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { callerAuthIdentity } from "@/lib/authServer";
import { boundedJson } from "@/lib/boundedRequest.server";
import { log } from "@/lib/log";
import { isLimited } from "@/lib/pintDrops";
import type { PubGuestRewards, PubReward } from "@/lib/pubRewards";
import { pubRewardsStore } from "@/lib/pubRewardsStore";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";
import { resolveCanonicalVenueId } from "@/lib/venueAliases";
import { venueOperatorsStore } from "@/lib/venueOperatorsStore";

assertServerEnv();

const VENUE_ID_MAX = 120;

function unavailable(error: unknown): Response {
  log("error", "pub_rewards.failed", { error: error instanceof Error ? error.message : String(error) });
  return publicApiError("Rewards are unavailable just now. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
}

const limited = () => publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });

function readVenue(raw: unknown): string | null {
  const venueId = typeof raw === "string" ? raw.trim() : "";
  return venueId && venueId.length <= VENUE_ID_MAX ? venueId : null;
}

async function offered(venueId: string): Promise<{ rewards: PubReward[]; operators: string[] }> {
  const rewards = await pubRewardsStore().listRewards(venueId);
  if (rewards.length === 0) return { rewards, operators: [] };
  const operators = await venueOperatorsStore().verifiedOperatorAccountIds(venueId);
  return { rewards: operators.length > 0 ? rewards : [], operators };
}

export async function GET(request: Request): Promise<Response> {
  const asked = readVenue(new URL(request.url).searchParams.get("venueId"));
  if (!asked) return publicApiError("Ask for a pub.", "INVALID_REQUEST", 400);
  const key = `pub-rewards-read:${hashIp(clientIp(request))}`;
  if (await isLimited(key, key, 120, 60_000, { read: true })) return limited();
  try {
    const venueId = await resolveCanonicalVenueId(asked);
    const { rewards } = await offered(venueId);
    const identity = rewards.length > 0 ? await callerAuthIdentity(request) : null;
    const store = pubRewardsStore();
    // The code first: a guest who reads that it was used must also read what it changed.
    const waiting = identity ? await store.codeWaiting(identity.id, venueId) : false;
    const visits = identity ? await store.balance(identity.id, venueId) : null;
    return jsonNoStore({ rewards, visits, waiting } satisfies PubGuestRewards);
  } catch (error) {
    return unavailable(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const identity = await callerAuthIdentity(request);
  if (!identity) return publicApiError("Sign in to collect visits.", "UNAUTHENTICATED", 401);
  const key = `pub-reward-code:${identity.id}`;
  if (await isLimited(key, key, 10, 60_000, { failClosed: true })) return limited();
  let body: { venueId?: unknown; rewardId?: unknown };
  try {
    body = (await boundedJson(request, 512) ?? {}) as typeof body;
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const asked = readVenue(body.venueId);
  if (!asked) return publicApiError("Ask for a pub.", "INVALID_REQUEST", 400);
  try {
    const venueId = await resolveCanonicalVenueId(asked);
    const { rewards, operators } = await offered(venueId);
    const reward = body.rewardId === undefined ? null : rewards.find((row) => row.id === body.rewardId);
    if (rewards.length === 0 || reward === undefined) {
      return publicApiError("This pub does not offer that any more.", "REWARD_NOT_FOUND", 404);
    }
    if (operators.includes(identity.id)) {
      return publicApiError("You run this pub, so your own visits do not count.", "OWN_PUB", 409);
    }
    const store = pubRewardsStore();
    if (reward && await store.balance(identity.id, venueId) < reward.visits) {
      return publicApiError("You need more visits for that.", "NOT_ENOUGH_VISITS", 409);
    }
    return jsonNoStore(await store.issueCode(identity.id, venueId, reward?.id ?? null), { status: 201 });
  } catch (error) {
    return unavailable(error);
  }
}
