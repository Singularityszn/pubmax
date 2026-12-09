// The browser half of a Plan's cover photo. The Plan member cookie authorises
// every call, so no token passes through this module.

import { errorMessageFrom, offlineOrMessage, readApiJson } from "@/lib/apiErrorMessage";
import { fitMomentPhoto } from "@/lib/momentPhotoFit";
import { isPlanCoverState, PLAN_COVER_FIELD, type PlanCoverState } from "@/lib/planCover";
import { fetchPlanSeat } from "@/lib/planSessionCapability";
import { unreadableImageMessageFor } from "@/lib/profileImagePicker";
import { discardBody } from "@/lib/responseBody";
import { UPLOAD_PHOTO_MAX_BYTES, UPLOAD_PHOTO_MAX_LABEL } from "@/lib/uploadBodyLimit";

export type PlanCoverChange = { ok: true; cover: PlanCoverState } | { ok: false; message: string };

const COVER_LONG_EDGE = 1600;
const FAILED = "Could not save the cover photo. Try again.";

/** What this reader may know about the cover, or null when the read did not answer. */
export async function readPlanCover(planId: string, signal?: AbortSignal): Promise<PlanCoverState | null> {
  try {
    const response = await fetchPlanSeat(`/api/plans/${planId}/cover?meta=1`, { cache: "no-store", signal });
    if (!response.ok) {
      discardBody(response);
      return null;
    }
    const body = await readApiJson(response);
    return isPlanCoverState(body) ? body : null;
  } catch {
    return null;
  }
}

async function change(planId: string, init: RequestInit): Promise<PlanCoverChange> {
  try {
    const response = await fetchPlanSeat(`/api/plans/${planId}/cover`, init);
    const body = await readApiJson(response);
    if (response.ok && isPlanCoverState(body)) return { ok: true, cover: body };
    return { ok: false, message: errorMessageFrom(body, FAILED) };
  } catch {
    return { ok: false, message: offlineOrMessage(FAILED) };
  }
}

/** Fits the photo under the upload limit as a JPEG in the browser, then sends it. */
export async function uploadPlanCover(planId: string, file: File): Promise<PlanCoverChange> {
  const fitted = await fitMomentPhoto(file, UPLOAD_PHOTO_MAX_BYTES, undefined, COVER_LONG_EDGE);
  if (fitted.outcome === "unreadable") {
    return { ok: false, message: unreadableImageMessageFor("photo", /hei[cf]/i.test(`${file.type} ${file.name}`)) };
  }
  if (fitted.outcome === "too-large") return { ok: false, message: `Cover photo must be ${UPLOAD_PHOTO_MAX_LABEL} or smaller.` };
  const form = new FormData();
  form.set(PLAN_COVER_FIELD, fitted.file);
  return change(planId, { method: "POST", body: form });
}

export function removePlanCover(planId: string): Promise<PlanCoverChange> {
  return change(planId, { method: "DELETE" });
}
