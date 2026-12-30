import type { OpenNowState } from "@/lib/openNow";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { hiddenVenueKinds, type VenueKindVisibility } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";

export type UkBaseKindFilter = {
  hides: (pub: UkBasePub) => boolean;
  /** The place the reader opened. It keeps its pin, as our own places do (`withForcedVenue`). */
  openedId: string;
  /** One overview bubble counts pubs and bars together, so neither can leave it. */
  hidesOverview: boolean;
};

/**
 * The venue kind and Open now switches on the OpenStreetMap layer.
 * Our own record decides the kind of a place that both hold, so a
 * switch cannot hide our pin and bring the same place back under the OSM kind.
 */
export function ukBaseKindFilter(
  visibility: VenueKindVisibility,
  experienceLens: string,
  venueById: ReadonlyMap<string, Venue>,
  openedId = "",
  openNowStateById?: ReadonlyMap<string, OpenNowState> | null,
): UkBaseKindFilter | null {
  const hidden = new Set<string>(hiddenVenueKinds(visibility, experienceLens));
  if (hidden.size === 0 && !openNowStateById) return null;
  return {
    openedId,
    hides: (pub) => {
      if (pub.curatedVenueId && openNowStateById?.get(pub.curatedVenueId) === false) return true;
      const own = venueById.get(pub.curatedVenueId);
      return hidden.has(own ? (own.kind ?? "pub") : pub.kind);
    },
    hidesOverview: hidden.has("pub") || hidden.has("bar"),
  };
}
