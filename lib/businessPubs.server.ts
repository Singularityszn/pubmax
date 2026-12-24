import "server-only";

import type { BusinessPub } from "@/lib/businessPubs";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import { venueOperatorsStore } from "@/lib/venueOperatorsStore";

/** The pubs this account runs or has asked to run. THROWS when the claims or the pub list cannot be read. */
export async function readBusinessPubs(accountId: string): Promise<BusinessPub[]> {
  const store = venueOperatorsStore();
  const pubs = new Map<string, BusinessPub>();
  for (const claim of await store.listForAccount(accountId)) {
    const lookup = await lookupCanonicalVenue(claim.venueId);
    if (lookup.status === "unavailable") throw new Error("The pub list is unavailable");
    if (lookup.status !== "found" || lookup.venue.retired || pubs.has(lookup.canonicalId)) continue;
    // A pub can hold claims under a former id. The store decides which one counts.
    const current = await store.getForAccountVenue(accountId, lookup.canonicalId) ?? claim;
    pubs.set(lookup.canonicalId, {
      venueId: lookup.canonicalId,
      name: lookup.venue.name,
      area: lookup.venue.borough,
      state: current.verificationState,
    });
  }
  return [...pubs.values()];
}
