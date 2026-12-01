import { sendAlert } from "@/lib/alertSink";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { assertCronRequest } from "@/lib/cronAuth";
import { createCrewSeeAgainStore } from "@/lib/crewSeeAgainStore.server";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function GET(request: Request) {
  const denied = assertCronRequest(request);
  if (denied) return denied;
  try {
    return jsonNoStore(await createCrewSeeAgainStore().expire());
  } catch {
    console.error("[expire-see-again] Private record expiry failed. Operator action is required.");
    sendAlert({ source: "expire-see-again", text: "Private record expiry failed. Operator action is required." });
    return publicApiError("Private record expiry failed.", "SEE_AGAIN_EXPIRY_FAILED", 503, { retryable: true });
  }
}
