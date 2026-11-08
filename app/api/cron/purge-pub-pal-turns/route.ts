import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { assertCronRequest } from "@/lib/cronAuth";
import { purgeExpiredPubPalToolTurns } from "@/lib/pubPalToolTurnStore";
import { withCronRun } from "@/lib/cronRun";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

async function runJob(request: Request): Promise<Response> {
  const denied = assertCronRequest(request);
  if (denied) return denied;
  try {
    await purgeExpiredPubPalToolTurns();
    return jsonNoStore({ ok: true });
  } catch {
    return publicApiError("Pub Pal line cleanup is unavailable.", "UNAVAILABLE", 503, {
      retryable: true,
      compatibilityFields: { ok: false },
    });
  }
}

export const GET = withCronRun("purge-pub-pal-turns", runJob);
