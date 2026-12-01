import "server-only";

import { createHash } from "node:crypto";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import { publicApiError, publicApiErrorFromStatus } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { signedUuid, validClientRequestKey } from "@/lib/clientRequestKey.server";
import type { ContributionIdentityResolution } from "@/lib/contributionIdentity.server";
import { menuPricesFrom } from "@/lib/menuCheck";
import { pintDropAuthorityKey } from "@/lib/pintDropAuthority.server";
import { signalPintDropLanded } from "@/lib/pintDropsBroadcast.server";
import { PintDropReplayConflictError } from "@/lib/pintDropReplay";
import { PhotoRefusalError, pintDropsStore } from "@/lib/pintDropsStore";
import { receiptPhotoRefusal } from "@/lib/receiptPhoto.server";
import { resolveWritableVenueId } from "@/lib/venueWriteTarget.server";
import { communityWriteIsLimited } from "@/lib/communityWriteLimit.server";

export async function submitMenuCheck(
  body: Record<string, unknown>,
  photo: File | null,
  contributor: Extract<ContributionIdentityResolution, { ok: true }>,
): Promise<Response> {
  const frozen = socialFreezeResponse();
  if (frozen) return frozen;
  if (typeof body.venueId !== "string" || !validClientRequestKey(body.clientRequestId) || !photo) {
    return publicApiError("Choose a pub and a menu photo.", "INVALID_REQUEST", 400);
  }
  let input: unknown;
  try { input = JSON.parse(String(body.rows)); } catch { input = null; }
  const rows = menuPricesFrom(body.venueId, input);
  if (!rows) return publicApiError("Check the name, serving and price for each drink.", "INVALID_REQUEST", 400);
  const venue = await resolveWritableVenueId(body.venueId, { pubsOnly: true });
  if (!venue.ok) return publicApiErrorFromStatus(venue.error, venue.status);
  const refusal = await receiptPhotoRefusal(photo);
  if (refusal) return publicApiError(refusal, "INVALID_REQUEST", 400);
  if (await communityWriteIsLimited(contributor.actor, venue.venueId)) {
    return publicApiError("Too many price logs, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }
  try {
    const photoHash = createHash("sha256").update(new Uint8Array(await photo.arrayBuffer())).digest("hex");
    const result = await pintDropsStore().create({
      id: signedUuid(`menu-check:${contributor.accountId}:${venue.venueId}:${body.clientRequestId}:${photoHash}`),
      venueId: venue.venueId, handle: contributor.handle,
      authorityKey: pintDropAuthorityKey(venue.venueId, contributor.accountId),
      drink: "", priceGbp: null, menuPrices: rows,
      passedDownNote: "Menu checked", era: "", createdAt: new Date().toISOString(),
      provenance: "contributor", status: "visible", visibility: "public",
    }, { venue: photo, pint: null, receipt: null });
    if (result.created) signalPintDropLanded();
    return jsonNoStore({ id: result.id, checkedAt: result.createdAt }, { status: result.created ? 201 : 200 });
  } catch (error) {
    if (error instanceof PhotoRefusalError) return publicApiError(error.message, "INVALID_REQUEST", 400);
    if (error instanceof PintDropReplayConflictError) {
      return publicApiError("This menu was already saved with different prices.", "CONFLICT", 409);
    }
    return publicApiError("The menu could not be saved. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
}
