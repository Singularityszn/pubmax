import { basePubPint, basePubsWithLoggedPints, pintsByBasePub } from "@/lib/loggedPints";
import type { NearPriceTrustItem } from "@/lib/nearPriceTrustEvidence";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { linkedPlanPubId } from "@/lib/venuePlanDoor";

/** Joined pins use their city listing. A Plan takes only confirmed corrections to a listed pint. */
export function nationalPlanPubs(pubs: UkBasePub[], logged: readonly NearPriceTrustItem[]): Map<string, PlanVenueOption> {
  const confirmed = logged.filter((pint) => pint.confirmed);
  const sources = new Map(confirmed.map((pint) => [pint.venueId, pint.publisher]));
  const options = new Map<string, PlanVenueOption>();
  for (const pub of basePubsWithLoggedPints(pubs, pintsByBasePub(confirmed, []))) {
    if (linkedPlanPubId(pub) !== pub.id) continue;
    const { id, name, address, lat, lng } = pub;
    const pint = basePubPint(pub);
    options.set(id, { id, name, address, lat, lng,
      ...(pint ? {
        listedPint: { pence: pint[0], observedAt: pint[1] || null, sourceLabel: sources.get(id) ?? null, sourceUrl: null },
      } : {}),
    });
  }
  return options;
}
