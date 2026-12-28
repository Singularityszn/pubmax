import "server-only";

import { isDatedPriceLog, isPintPricedDrop } from "@/lib/pintDropPrice";
import { validateCommunityPrice, type CommunityPrice } from "@/lib/communityPrice";
import { submitCommunityPrice } from "@/lib/communityPriceStore";
import { communityWriteIsLimited } from "@/lib/communityWriteLimit.server";
import { resolveContributionIdentity } from "@/lib/contributionIdentity.server";
import { log } from "@/lib/log";
import { visibilityOf, type PintDrop } from "@/lib/pintDrops";
import { syncTrustAfterPriceWrite } from "@/lib/priceTrustImpact.server";
import { resolvePriceVenueId } from "@/lib/venueWriteTarget.server";

export type DropCommunityPrice =
  | { status: "saved"; price: CommunityPrice }
  | { status: "failed" }
  | { status: "none" };

const NONE: DropCommunityPrice = { status: "none" };
const FAILED: DropCommunityPrice = { status: "failed" };

/**
 * The community price of a logged pint, so a log counts the same from this
 * door as from `/api/price-submit`. It carries the time of the stored drop:
 * a retry writes the same row, and never over a newer price from the account.
 * Only a public drop counts. An account has one price row per pub and drink,
 * with a public id, so a row written by both a named and an anonymous log
 * would name the person behind the anonymous one. Never throws: the drop is
 * already saved, so a failure here is an answer and not an error.
 */
export async function recordDropCommunityPrice(
  request: Request,
  logged: PintDrop,
  stored: Pick<PintDrop, "status" | "createdAt">,
): Promise<DropCommunityPrice> {
  try {
    return await writeDropCommunityPrice(request, logged, stored);
  } catch (err) {
    log("error", "pint_drops.community_price_failed", {
      venueId: logged.venueId,
      error: err instanceof Error ? err.message : String(err),
    });
    return FAILED;
  }
}

async function writeDropCommunityPrice(
  request: Request,
  logged: PintDrop,
  stored: Pick<PintDrop, "status" | "createdAt">,
): Promise<DropCommunityPrice> {
  if (stored.status !== "visible" || visibilityOf(logged) !== "public") return NONE;
  if (!isDatedPriceLog(logged) || !isPintPricedDrop(logged)) return NONE;
  const pub = await resolvePriceVenueId(logged.venueId, { drinkCategory: "beer", drinkSubtype: undefined });
  if (!pub.ok) return pub.status === 503 ? FAILED : NONE;
  const valid = validateCommunityPrice({ venueId: pub.venueId, drinkCategory: "beer", priceGbp: logged.priceGbp });
  if (!valid.ok) return NONE;
  const contributor = await resolveContributionIdentity(request);
  if (!contributor.ok) return contributor.httpStatus === 503 ? FAILED : NONE;
  if (await communityWriteIsLimited(contributor.actor, pub.venueId)) return FAILED;
  const { price, failed } = await submitCommunityPrice({
    ...valid.value,
    actor: contributor.actor,
    contributorHandle: contributor.handle,
  }, Date.parse(stored.createdAt));
  if (failed || !price) return FAILED;
  await syncTrustAfterPriceWrite(price.venueId, price.drinkCategory);
  return { status: "saved", price };
}
