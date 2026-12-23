import {
  crawlAccessFromUrl,
  crawlAdmissionPreview,
  isSocialCrewId,
  socialCrewPublicJson,
  socialCrewPublicNotFoundResponse,
  socialCrewPublicUnavailableResponse,
} from "@/lib/socialCrewHttp";
import { loadOpenCrawlPublicPreview } from "@/lib/openCrawlShareCard.server";
import { resolveSocialAccess } from "@/lib/socialAccessServer";
import { createSocialCrewStore } from "@/lib/socialCrewStore";
import { isSupabaseConfigured } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ crewId: string }> };
const store = createSocialCrewStore();

/**
 * Account-free preview for an open crawl or a current unlisted share link.
 * The database owns visibility and lifecycle. The current venue/POI index is the meeting-point
 * authority. The Social Crews notice at /privacy#crews owns the public
 * disclosure contract. Joining remains on the verified Social route.
 */
export async function GET(request: Request, context: Context): Promise<Response> {
  const { crewId } = await context.params;
  if (!isSocialCrewId(crewId)) return socialCrewPublicNotFoundResponse();

  const { share } = crawlAccessFromUrl(request);
  let admission;
  if (isSupabaseConfigured()) {
    try {
      const access = await resolveSocialAccess(request);
      if (!access.available || access.state === "preview") return socialCrewPublicUnavailableResponse();
      admission = await store.readAdmission(crewId, access.state === "verified" ? access.actor : null, { share });
      if (admission === null) return socialCrewPublicNotFoundResponse();
    } catch {
      return socialCrewPublicUnavailableResponse();
    }
  }
  const result = await loadOpenCrawlPublicPreview(crewId);
  if (!result.ok) {
    if (result.reason === "missing" && share && admission) {
      return socialCrewPublicJson({ ...crawlAdmissionPreview(admission), crewId });
    }
    return result.reason === "missing"
      ? socialCrewPublicNotFoundResponse()
      : socialCrewPublicUnavailableResponse();
  }
  const { card, meetingPoint } = result;
  const details = admission ? await store.readOpenCrawl(crewId).catch(() => null) : null;
  return socialCrewPublicJson({
    kind: "public",
    crewId: card.crewId,
    title: card.title,
    hostHandle: card.hostHandle,
    startsAt: new Date(card.startsAt).toISOString(),
    meetingPoint,
    ...(card.meetingPubClosure ? { meetingPubClosure: card.meetingPubClosure } : {}),
    area: card.area,
    placesLeft: card.placesLeft,
    spendBand: card.spendBand,
    stillTrue: result.stillTrue,
    ...(admission ? { acceptsRequests: admission.acceptsRequests } : {}),
    ...(details ? { message: details.description, tags: details.tags ?? [] } : {}),
  });
}
