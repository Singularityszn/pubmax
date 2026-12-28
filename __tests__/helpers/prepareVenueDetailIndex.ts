import { LONDON_VENUE_OSM_FILE } from "@/lib/londonVenueOsmFile.mjs";
import { buildOnce } from "@/scripts/lib/buildOnce";

/**
 * Rebuild the venue detail index from this tree before any worker reads it.
 *
 * A checkout can leave stale gitignored files. Keep the detail rows and both
 * indexes together so workers never race a rebuild or reuse a partial set.
 */
export default function prepareVenueDetailIndex(): void {
  buildOnce(
    ["scripts/build_slim_index.mjs", "--details-only"],
    ["data/generated/venue_detail_index.json", "data/generated/venue_details.jsonl", LONDON_VENUE_OSM_FILE],
    { DEPLOYMENT_VERSION: "local" },
  );
}
