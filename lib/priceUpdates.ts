import type { Provenance } from "@/lib/curation";
import type { Venue } from "@/lib/venues";

type PriceProvenance = {
  provenance: Provenance;
  sourceLabel: string;
  sourceUrl: string;
  observedAt: string;
};

export type PricedVenue = Venue & {
  sourcedPrice: PriceProvenance | null;
};
