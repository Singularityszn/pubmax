import { publicApiError } from "@/lib/apiError";
import { isModerator } from "@/lib/adminAuth";
import { boundedJson } from "@/lib/boundedRequest.server";
import { isLimited } from "@/lib/pintDrops";
import { socialPostVideoStore } from "@/lib/socialPostVideoStore";
import { reviewStory, storiesForReview, streamSocialStory } from "@/lib/socialStoryStore.server";
import { clientIp, hashIp } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "private, no-store" };

function forbidden(): Response {
  return publicApiError("Moderator access required.", "FORBIDDEN", 403, { headers: NO_STORE });
}

export async function GET(request: Request): Promise<Response> {
  if (!isModerator(request)) return forbidden();
  const params = new URL(request.url).searchParams;
  const postId = params.get("postId");
  try {
    const storyId = params.get("storyId");
    if (storyId !== null) {
      const story = UUID.test(storyId) ? (await storiesForReview()).find(({ id }) => id === storyId) : undefined;
      const media = story ? await streamSocialStory(request, story) : null;
      return media ?? publicApiError("Story not found.", "NOT_FOUND", 404, { headers: NO_STORE });
    }
    if (params.get("queue") === "stories") return Response.json({ stories: await storiesForReview() }, { headers: NO_STORE });
    if (postId) {
      if (!UUID.test(postId)) return publicApiError("Video not found.", "NOT_FOUND", 404, { headers: NO_STORE });
      if (params.get("asset") === "poster") {
        const poster = await socialPostVideoStore().moderatorPoster(postId);
        if (!poster) return publicApiError("Cover not found.", "NOT_FOUND", 404, { headers: NO_STORE });
        return "redirect" in poster
          ? new Response(null, { status: 302, headers: { Location: poster.redirect, ...NO_STORE } })
          : new Response(poster.bytes, { headers: { "Content-Type": "image/jpeg", "X-Content-Type-Options": "nosniff", ...NO_STORE } });
      }
      const playback = await socialPostVideoStore().moderatorPlayback(postId);
      if (!playback) return publicApiError("Video not found.", "NOT_FOUND", 404, { headers: NO_STORE });
      if ("redirect" in playback) return new Response(null, { status: 302, headers: { Location: playback.redirect, ...NO_STORE } });
      return new Response(new Uint8Array(playback.bytes), { headers: { "Content-Type": playback.contentType, ...NO_STORE } });
    }
    return Response.json({ videos: await socialPostVideoStore().heldQueue(50) }, { headers: NO_STORE });
  } catch {
    return publicApiError("Video moderation is unavailable.", "UNAVAILABLE", 503, { retryable: true, headers: NO_STORE });
  }
}

export async function POST(request: Request): Promise<Response> {
  const limiterKey = `admin-social-videos:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 60)) {
    return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true, headers: NO_STORE });
  }
  if (!isModerator(request)) return forbidden();
  let input: unknown;
  try {
    input = await boundedJson(request);
  } catch {
    return publicApiError("Decision is not valid.", "MALFORMED_REQUEST", 400, { headers: NO_STORE });
  }
  const raw = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const story = raw.storyId !== undefined;
  const target = story ? raw.storyId : raw.postId;
  const id = typeof target === "string" && UUID.test(target) ? target : null;
  const decision = raw.decision === "approved" || raw.decision === "rejected" ? raw.decision : null;
  const expectedRevision = typeof raw.expectedRevision === "number" && Number.isSafeInteger(raw.expectedRevision)
    && raw.expectedRevision >= 0 ? raw.expectedRevision : null;
  if (!id || !decision || Object.keys(raw).length !== (story ? 3 : 2) || (story && expectedRevision === null)) {
    return publicApiError("Decision is not valid.", "INVALID_REQUEST", 400, { headers: NO_STORE });
  }
  try {
    const reviewed = story
      ? await reviewStory(id, decision, expectedRevision!)
      : await socialPostVideoStore().review(id, decision);
    if (story && !reviewed) {
      return publicApiError("Story review changed. Refresh the queue.", "CONFLICT", 409, { headers: NO_STORE });
    }
    return reviewed
      ? Response.json({ ok: true }, { headers: NO_STORE })
      : publicApiError("Video not found.", "NOT_FOUND", 404, { headers: NO_STORE });
  } catch {
    return publicApiError("Video moderation is unavailable.", "UNAVAILABLE", 503, { retryable: true, headers: NO_STORE });
  }
}
