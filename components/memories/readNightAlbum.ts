import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionJson } from "@/lib/authedFetch";
import type { StoryWorkspace } from "@/lib/nightAlbum";

export async function readNightAlbum(storyId: string, signal: AbortSignal): Promise<StoryWorkspace> {
  const { response, body } = await authedActionJson<StoryWorkspace & { error?: string }>(
    `/api/night-stories/${encodeURIComponent(storyId)}/workspace`,
    { cache: "no-store", signal }, { requiresIdentity: true },
  );
  if (!response.ok || body.story?.id !== storyId || !Array.isArray(body.contributors) || !Array.isArray(body.moments)
    || (body.story.membership && body.story.membership.status !== "accepted")) {
    throw new Error(errorMessageFrom(body, "Couldn’t load the photos."));
  }
  return body;
}
