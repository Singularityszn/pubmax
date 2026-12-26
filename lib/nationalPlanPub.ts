import type { PlanVenueOption } from "@/lib/planVenueOptions";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { linkedPlanPubId } from "@/lib/venuePlanDoor";

/** Joined pins use their city listing, including its access rules and price. */
export function nationalPlanPub(pub: UkBasePub): PlanVenueOption | null {
  if (linkedPlanPubId(pub) !== pub.id) return null;
  const { id, name, address, lat, lng, listedPint } = pub;
  return { id, name, address, lat, lng,
    ...(listedPint && pub.currency !== "EUR" ? {
      listedPint: { pence: listedPint[0], observedAt: listedPint[1], sourceLabel: null, sourceUrl: null },
    } : {}),
  };
}
