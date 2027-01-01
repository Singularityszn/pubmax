// Community-observation moderation queue for the admin console.
//   GET                    → { prices: ModeratorCommunityPrice[] }
//   POST { action, id, note? } → { ok: true }   action ∈ hide | restore | reconcile
//
// The complaint side of the community observation path: readers flag a figure or
// a venue signal via POST /api/price-submit { action: "report" }, this route is
// where a human acts on the flag. Same review-action shape and the same admin
// gate (x-admin-token header OR httpOnly session cookie; lib/adminAuth.ts) as
// the Pint Drop and comment queues.
//
// ONE queue, TWO shapes. Each row says which it is (`kind`): a price carries its
// drink and figure, a venue signal its question and categorical answer. This is
// the removal means for a wrong character or step-free claim, so there is no
// separate console and no second API for them.
//
// HIDE, NEVER DELETE. `hide` stamps the observation hidden and `restore` clears
// the stamp; the row, its answer, its date and its report metadata all survive
// either way, so a wrong call is reversible and the audit trail is intact. A
// hidden signal leaves the venue sheet, the corroboration count and the
// established answer together, exactly as a hidden price leaves the map.
//
// A submitter is never identified here: the queue DTO carries the observation
// and its report metadata, and the actor token stays inside the store.

import { requireJsonObject } from "@/lib/boundedRequest.server";
import { isModerator } from "@/lib/adminAuth";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import {
  listCommunityPricesForReviewWithStatus,
  moderateCommunityPriceWithState,
} from "@/lib/communityPriceStore";
import {
  reconcilePriceTrustForObservation,
  syncTrustAfterPriceHidden,
  syncTrustAfterPriceRestored,
} from "@/lib/priceTrustImpact.server";
import { isLimited } from "@/lib/pintDrops";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";
import { readString } from "@/lib/textClean";

assertServerEnv();

/** A moderator clears a queue a tap at a time, so this is per minute and wide. */
const MODERATION_WRITE_LIMIT = 60;

function forbidden(): Response {
  return publicApiError("Not authorised.", "FORBIDDEN", 403);
}

export async function GET(request: Request): Promise<Response> {
  if (!isModerator(request)) return forbidden();

  const ipKey = hashIp(clientIp(request));
  if (await isLimited(`admin-prices:${ipKey}`, `admin-prices:${ipKey}`)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  const result = await listCommunityPricesForReviewWithStatus();
  if (result.degraded) {
    return publicApiError("We couldn't load community prices. Try again.", "UNAVAILABLE", 503, {
      retryable: true,
    });
  }
  return jsonNoStore({ prices: result.prices }, { status: 200 });
}

export async function POST(request: Request): Promise<Response> {
  if (!isModerator(request)) return forbidden();

  // Behind the gate and still metered: a leaked token is one address, not an
  // unmetered loop over trust reconciliation. Its own key, so polling the queue
  // spends nothing here.
  const ipKey = hashIp(clientIp(request));
  const writeKey = `admin-prices-write:${ipKey}`;
  if (await isLimited(writeKey, writeKey, MODERATION_WRITE_LIMIT)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await request.json());
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const id = readString(body.id);
  if (!id) return publicApiError("Missing report id.", "INVALID_REQUEST", 400);

  const action = readString(body.action);
  if (action !== "hide" && action !== "restore" && action !== "reconcile") {
    return publicApiError("Unknown action.", "INVALID_REQUEST", 400);
  }

  try {
    if (action === "reconcile") {
      const reconciliation = await reconcilePriceTrustForObservation(id);
      if (reconciliation.status === "not-found") {
        return publicApiError("Report not found.", "NOT_FOUND", 404);
      }
      if (reconciliation.status === "unavailable") {
        return publicApiError(
          "We couldn't save that. Try again.",
          "UNAVAILABLE",
          503,
          { retryable: true },
        );
      }
      return jsonNoStore({ ok: true }, { status: 200 });
    }

    const result = await moderateCommunityPriceWithState(
      id,
      action === "hide",
      readString(body.note),
    );
    if (result.status === "unavailable") {
      return publicApiError("This isn't working right now. Try again.", "UNAVAILABLE", 503, {
        retryable: true,
      });
    }
    if (result.status === "not-found") {
      return publicApiError("Report not found.", "NOT_FOUND", 404);
    }
    if (result.status === "ok" && result.kind === "signal") {
      return jsonNoStore({ ok: true }, { status: 200 });
    }
    const reconciliation = action === "hide"
      ? await syncTrustAfterPriceHidden(id)
      : await syncTrustAfterPriceRestored(id);
    if (reconciliation.status === "unavailable") {
      const state = action === "hide" ? "hidden" : "restored";
      return publicApiError(
        `Community observation was ${state}, but its trust credit could not be updated. Try again.`,
        "TRUST_RECONCILIATION_UNAVAILABLE",
        503,
        { retryable: true },
      );
    }
    return jsonNoStore({ ok: true }, { status: 200 });
  } catch {
    return publicApiError("This isn't working right now. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
}
