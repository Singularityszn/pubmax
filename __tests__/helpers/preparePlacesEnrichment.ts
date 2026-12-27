import { buildOnce } from "@/scripts/lib/buildOnce";

/** Match build-time venue evidence before any worker reads the real dataset. */
export default function preparePlacesEnrichment(): void {
  buildOnce(
    ["--import", "tsx", "scripts/build_places_enrichment.mjs"],
    ["data/generated/places_enrichment", "data/places_enrichment_stamp.json"],
  );
}
