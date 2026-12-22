"use client";

import { useMemo } from "react";

import type { CityId } from "@/lib/cities";
import { withinReachOfCentre } from "@/lib/mapPriceAreas";
import { venuesNearRecoveryCentre } from "@/lib/mapRecovery";
import type { Venue } from "@/lib/venues";

// Accessibility contract: derive list membership from MapLibre's exact coordinate
// projection after every product filter that controls canvas membership.
// Before the first projection, empty is the only honest answer.
// While the canvas stalls, the list shows the same loaded venues as the recovery prices.
export function useMapVenueListVenues({
  cityId,
  venues,
  visible,
  stalled,
  recoveryCentre: [lng, lat],
  centre,
}: {
  cityId: CityId;
  venues: Venue[];
  visible: { cityId: CityId; curatedVenueIds: string[] } | null;
  stalled: boolean;
  recoveryCentre: [number, number];
  /** The settled middle of the map. */
  centre: [number, number];
}): { inView: Venue[]; listed: Venue[] } {
  const inView = useMemo(() => {
    if (stalled) return venuesNearRecoveryCentre(venues, [lng, lat]);
    if (visible?.cityId !== cityId) return [];
    const visibleIds = new Set(visible.curatedVenueIds);
    return venues.filter((venue) => visibleIds.has(venue.id));
  }, [cityId, venues, visible, stalled, lng, lat]);
  // Zoomed out over the country, a city at the edge of the view is not a list of pubs here.
  const listed = useMemo(
    () => stalled ? inView : withinReachOfCentre(inView, centre, (venue) => [venue.longitude, venue.latitude]),
    [centre, inView, stalled],
  );
  return { inView, listed };
}
