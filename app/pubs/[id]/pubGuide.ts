import { log } from "@/lib/log";
import { cityGuideForPub } from "@/lib/ukTownPints.server";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";
import { boroughGuide } from "./NextPubs";

/** The borough or city guide that lists this pub. The page still answers without it. */
export async function pubGuide(pub: Pick<Venue, "id" | "name" | "kind">, borough: string | null | undefined) {
  if (borough || !isPublicRankablePub(pub)) return boroughGuide(borough);
  return cityGuideForPub(pub.id).catch((error) => {
    log("error", "city_guide.unread", { error: error instanceof Error ? error.message : String(error) });
    return null;
  });
}
