import { authUnavailableError, publicApiError } from "@/lib/apiError";
import { clientIp, hashIp } from "@/lib/supabase";
import { isLimited } from "@/lib/pintDrops";
import { jsonNoStore } from "@/lib/apiResponses";
import { verifyCallerAuth } from "@/lib/authServer";
import { signedNightMomentPhotoUrl } from "@/lib/nightMomentMedia";
import { saveMomentFromRequest } from "@/lib/nightMomentIntake.server";
import { NIGHT_MEMORY_REFUSED_CODE } from "@/lib/momentPhotoIntake";
import { addNightMoment, listNightMoments } from "@/lib/nightMemoryStore";
import { socialFreezeResponse } from "@/lib/opsFreeze";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context): Promise<Response> {
  const verification = await verifyCallerAuth(request);
  if (verification.status === "unavailable") {
    return authUnavailableError();
  }
  const ownerId = verification.status === "verified" ? verification.identity.id : null;
  if (!ownerId) return publicApiError("Sign in to view Night Moments.", "UNAUTHENTICATED", 401);
  const { id } = await context.params;
  const moments = await listNightMoments(ownerId, id);
  return jsonNoStore({
    moments: await Promise.all(moments.map(async (moment) => ({
      ...moment,
      mediaUrl: await signedNightMomentPhotoUrl(moment.mediaObjectKey, moment.ownerId),
    }))),
  });
}

export async function POST(request: Request, context: Context): Promise<Response> {
  const limiterKey = `night-moment-create:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 30)) {
    return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }

  // Solo-operator emergency freeze (U15): posting a Night Moment is a social write.
  const frozen = socialFreezeResponse();
  if (frozen) return frozen;

  const verification = await verifyCallerAuth(request);
  if (verification.status === "unavailable") {
    return authUnavailableError();
  }
  const ownerId = verification.status === "verified" ? verification.identity.id : null;
  if (!ownerId) return publicApiError("Sign in to add a Night Moment.", "UNAUTHENTICATED", 401);
  const { id } = await context.params;
  const moment = await saveMomentFromRequest(request, ownerId, id, (body, photo) => addNightMoment(ownerId, id, body, photo));
  if (moment instanceof Response) return moment;
  return moment
    ? jsonNoStore({
        moment: {
          ...moment,
          mediaUrl: await signedNightMomentPhotoUrl(moment.mediaObjectKey, moment.ownerId),
        },
      }, { status: 201 })
    // Its own code, because the composer keeps its Memory id across a refusal
    // about the PHOTO and drops it only for a refusal about the MEMORY.
    : publicApiError("That Memory cannot accept this Moment.", NIGHT_MEMORY_REFUSED_CODE, 400);
}
