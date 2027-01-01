import "server-only";

import { createHash } from "node:crypto";

import { publicApiError } from "@/lib/apiError";
import { boundedFormData, boundedJson, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import type { NightMoment } from "@/lib/nightMemory";
import { removeNightMomentPhoto, uploadNightMomentPhoto } from "@/lib/nightMomentMedia";
import { PhotoRefusalError } from "@/lib/pintDropsStore";
import {
  UPLOAD_FIELDS_ALLOWANCE_BYTES,
  UPLOAD_PHOTO_MAX_BYTES,
  UPLOAD_PHOTO_MAX_LABEL,
} from "@/lib/uploadBodyLimit";

/**
 * Save the Moment in this request, with its photo when it carries one. A
 * Response is a refusal to pass on. Null means the Memory did not take it.
 */
export async function saveMomentFromRequest(
  request: Request,
  ownerId: string,
  memoryId: string,
  save: (body: unknown, photo: { mediaObjectKey: string | null; photoDigest: string | null }) => Promise<NightMoment | null>,
): Promise<NightMoment | Response | null> {
  let body: unknown;
  let uploadedKey: string | null = null;
  let photoDigest: string | null = null;
  if ((request.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    let form: FormData;
    try {
      // One photo and its few fields: nothing past that is buffered.
      form = await boundedFormData(request, UPLOAD_PHOTO_MAX_BYTES + UPLOAD_FIELDS_ALLOWANCE_BYTES);
    } catch (error) {
      if (error instanceof RequestBodyTooLargeError) {
        return publicApiError(`Photo must be ${UPLOAD_PHOTO_MAX_LABEL} or smaller.`, "TOO_LARGE", 413);
      }
      return publicApiError("We couldn't read that photo. Choose another.", "INVALID_REQUEST", 400);
    }
    const photo = form.get("photo");
    if (!(photo instanceof File) || photo.size === 0) {
      return publicApiError("Choose a photo.", "INVALID_REQUEST", 400);
    }
    try {
      photoDigest = createHash("sha256").update(new Uint8Array(await photo.arrayBuffer())).digest("hex");
      uploadedKey = await uploadNightMomentPhoto(ownerId, memoryId, photo);
    } catch (error) {
      // Only a refusal about the file itself is the caller's to hear. Every
      // other failure is Storage or config, so its text (raw Supabase wording)
      // never leaves the server and the caller gets one fixed retryable 503.
      if (error instanceof PhotoRefusalError) {
        return publicApiError(error.message, "INVALID_REQUEST", 400);
      }
      return publicApiError(
        "We couldn't save that photo. Your draft is safe. Try again.",
        "UNAVAILABLE",
        503,
        { retryable: true },
      );
    }
    body = {
      kind: "photo",
      caption: form.get("caption"),
      venueId: form.get("venueId"),
      occurredAt: form.get("occurredAt"),
      // Author-written photo description from the capture surface. Optional at
      // save time (a photo can be kept privately without one); it only becomes
      // REQUIRED at publication (the publish gate), never for a private save.
      altText: form.get("altText"),
      clientRequestId: form.get("clientRequestId"),
    };
  } else {
    try {
      body = await boundedJson(request);
    } catch {
      return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
    }
  }
  let moment: NightMoment | null;
  try {
    moment = await save(body, { mediaObjectKey: uploadedKey, photoDigest });
  } catch {
    // The row may have landed and name this photo, so the photo stays.
    return publicApiError("We couldn't save that photo. It's still here. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
  // A resent photo answers with the Moment it already made, so this copy goes.
  if (uploadedKey && moment?.mediaObjectKey !== uploadedKey) await removeNightMomentPhoto(uploadedKey, ownerId);
  return moment;
}
