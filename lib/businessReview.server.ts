import "server-only";

import { isModerator } from "@/lib/adminAuth";
import { callerAuthIdentity } from "@/lib/authServer";
import { comparisonMapHref, comparisonPubs, loadComparisonAddresses } from "@/lib/comparisonPubs.server";
import { venueNameReader } from "@/lib/venueNameReader.server";
import { toOperatorClaimDTO, type OperatorVerificationState } from "@/lib/venueOperators";
import { venueOperatorsStore } from "@/lib/venueOperatorsStore";

export function isBusinessAdmin(accountId: string): boolean {
  const configured = process.env.BUSINESS_ADMIN_ACCOUNT_ID?.trim().toLowerCase() ?? "";
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(configured)
    && configured === accountId;
}

export async function claimReviewer(request: Request) {
  // The local moderator shortcut must never open private business evidence.
  if (!request.headers.has("authorization") && process.env.ADMIN_TOKEN && isModerator(request)) {
    return { accountId: undefined };
  }
  const identity = await callerAuthIdentity(request);
  return identity && isBusinessAdmin(identity.id) ? { accountId: identity.id } : null;
}

const PAGE_SIZE = 25;

export async function readBusinessClaims(state: OperatorVerificationState, page: number | null, reviewerId?: string) {
  const range = page === null ? undefined : { offset: page * PAGE_SIZE, limit: PAGE_SIZE + 1 };
  const rows = await venueOperatorsStore().listForReview(state, range);
  const visible = range ? rows.slice(0, PAGE_SIZE) : rows;
  const pubs = await comparisonPubs(visible.map((claim) => claim.venueId));
  const addresses = visible.length ? await loadComparisonAddresses() : null;
  const nameOf = venueNameReader();
  const claims = await Promise.all(visible.map(async (claim, index) => {
    const pub = pubs[index];
    const found = pub?.status === "found" ? pub : null;
    return {
      ...toOperatorClaimDTO(claim),
      own: claim.accountId === reviewerId,
      venueName: found?.venue.name ?? await nameOf(claim.venueId),
      area: found && (found.address || addresses?.get(found.canonicalId) || found.venue.borough),
      mapHref: found && comparisonMapHref(found.venue),
    };
  }));
  return { claims, hasMore: rows.length > visible.length };
}
