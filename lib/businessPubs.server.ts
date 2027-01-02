import "server-only";

import type { BusinessPub } from "@/lib/businessPubs";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { comparisonPubs, isBusinessVenue } from "@/lib/comparisonPubs.server";
import { venueOperatorsStore } from "@/lib/venueOperatorsStore";

/** The pubs this account runs or has asked to run. THROWS when the claims or the pub list cannot be read. */
export async function readBusinessPubs(accountId: string): Promise<BusinessPub[]> {
  const store = venueOperatorsStore();
  const pubs = new Map<string, BusinessPub>();
  const claims = await store.listForAccount(accountId);
  const listings = await comparisonPubs(claims.map((claim) => claim.venueId));
  for (const [index, claim] of claims.entries()) {
    const lookup = listings[index]!;
    if (lookup.status === "unavailable") throw new Error("The pub list is unavailable");
    if (lookup.status !== "found" || lookup.venue.retired || pubs.has(lookup.canonicalId)) continue;
    if (isNationalBaseVenueId(claim.venueId) && !isBusinessVenue(lookup)) continue;
    // A pub can hold claims under a former id. The store decides which one counts.
    const current = await store.getForAccountVenue(accountId, lookup.canonicalId) ?? claim;
    pubs.set(lookup.canonicalId, {
      venueId: lookup.canonicalId,
      name: lookup.venue.name,
      area: lookup.address || lookup.venue.borough,
      state: current.verificationState,
      sentAt: current.createdAt,
      ...(current.reviewerNote && (current.verificationState === "rejected" || current.verificationState === "revoked") ? { reason: current.reviewerNote } : {}),
    });
  }
  return [...pubs.values()];
}
