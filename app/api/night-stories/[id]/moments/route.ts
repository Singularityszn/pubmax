import { publicApiError } from "@/lib/apiError";
import { clientIp, hashIp } from "@/lib/supabase";
import { isLimited } from "@/lib/pintDrops";
import { jsonNoStore } from "@/lib/apiResponses";
import { callerUserId } from "@/lib/authServer";
import { acceptedStoryMemoryId, addStoryMoment } from "@/lib/nightMemoryStore";
import { saveMomentFromRequest } from "@/lib/nightMomentIntake.server";
import { socialFreezeResponse } from "@/lib/opsFreeze";

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Context): Promise<Response> {
  const limiterKey = `night-story-moments:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 30)) {
    return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }

  // Solo-operator emergency freeze (U15): contributing a Story Moment is a social write.
  const frozen = socialFreezeResponse();
  if (frozen) return frozen;

  const actorId = await callerUserId(request);
  if (!actorId) return publicApiError("Sign in to contribute a Night Moment.", "UNAUTHENTICATED", 401);
  const { id } = await context.params;
  let memoryId: string | null;
  try {
    memoryId = await acceptedStoryMemoryId(actorId, id);
  } catch {
    return publicApiError("That Moment could not be saved. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
  const moment = memoryId
    ? await saveMomentFromRequest(request, actorId, memoryId, (body, photo) => addStoryMoment(actorId, id, body, photo))
    : null;
  if (moment instanceof Response) return moment;
  return moment
    ? jsonNoStore({ moment }, { status: 201 })
    : publicApiError("Accept the Story invitation before contributing.", "FORBIDDEN", 403);
}
