import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { authedActionFetch, authedActionJson } from "@/lib/authedFetch";

export async function uploadSocialVideo(video: File, signal?: AbortSignal): Promise<string> {
  const { response, body } = await authedActionJson<{ upload?: { uploadId: string; uploadUrl: string }; error?: string }>(
    "/api/social/videos/uploads",
    {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contentType: video.type, byteSize: video.size }),
      signal,
    },
    { requiresIdentity: true },
  );
  if (!response.ok || !body.upload) throw new Error(errorMessageFrom(body, "Couldn't upload that video. Try again."));
  const { uploadId, uploadUrl } = body.upload;
  const init = { method: "PUT", headers: { "Content-Type": video.type }, body: video, signal };
  const put = uploadUrl.startsWith("/")
    ? await authedActionFetch(uploadUrl, { ...init, credentials: "same-origin" }, { requiresIdentity: true })
    : await fetch(uploadUrl, init);
  if (!put.ok) throw new Error("Couldn't finish uploading that video. Try again.");
  return uploadId;
}
