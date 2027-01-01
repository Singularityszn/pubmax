import { publicApiError } from "@/lib/apiError";
import { isModerator } from "@/lib/adminAuth";
import { boundedJson } from "@/lib/boundedRequest.server";
import { isLimited } from "@/lib/pintDrops";
import { reviewStory, storiesForReview, streamSocialStory } from "@/lib/socialStoryStore.server";
import { clientIp, hashIp } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "private, no-store" };

function forbidden(): Response {
  return publicApiError("Only moderators can do that.", "FORBIDDEN", 403, { headers: NO_STORE });
}

export async function GET(request: Request): Promise<Response> {
  if (!isModerator(request)) return forbidden();
  const params = new URL(request.url).searchParams;
  try {
    const storyId = params.get("storyId");
    if (storyId !== null) {
      const story = UUID.test(storyId) ? (await storiesForReview()).find(({ id }) => id === storyId) : undefined;
      const media = story ? await streamSocialStory(request, story) : null;
      return media ?? publicApiError("Story not found.", "NOT_FOUND", 404, { headers: NO_STORE });
    }
    return Response.json({ stories: await storiesForReview() }, { headers: NO_STORE });
  } catch {
    return publicApiError("We couldn't load story reports. Try again.", "UNAVAILABLE", 503, { retryable: true, headers: NO_STORE });
  }
}

export async function POST(request: Request): Promise<Response> {
  const limiterKey = `admin-social-videos:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 60)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true, headers: NO_STORE });
  }
  if (!isModerator(request)) return forbidden();
  let input: unknown;
  try {
    input = await boundedJson(request);
  } catch {
    return publicApiError("Decision is not valid.", "MALFORMED_REQUEST", 400, { headers: NO_STORE });
  }
  const raw = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const target = raw.storyId;
  const id = typeof target === "string" && UUID.test(target) ? target : null;
  const decision = raw.decision === "approved" || raw.decision === "rejected" ? raw.decision : null;
  const expectedRevision = typeof raw.expectedRevision === "number" && Number.isSafeInteger(raw.expectedRevision)
    && raw.expectedRevision >= 0 ? raw.expectedRevision : null;
  const category = raw.category === "child_abuse_imagery" || raw.category === "terrorism" ? raw.category : null;
  if (!id || !decision || Object.keys(raw).some((key) => !["storyId", "decision", "expectedRevision", "category"].includes(key)) || expectedRevision === null
    || (decision === "rejected" && !category) || (decision === "approved" && raw.category != null)) {
    return publicApiError("Decision is not valid.", "INVALID_REQUEST", 400, { headers: NO_STORE });
  }
  try {
    if (!await reviewStory(id, decision, expectedRevision, category)) {
      return publicApiError("Story report changed. Refresh the reports.", "CONFLICT", 409, { headers: NO_STORE });
    }
    return Response.json({ ok: true }, { headers: NO_STORE });
  } catch {
    return publicApiError("Something went wrong. Try again.", "UNAVAILABLE", 503, { retryable: true, headers: NO_STORE });
  }
}
