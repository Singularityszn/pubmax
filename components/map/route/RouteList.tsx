"use client";

import { Footprints, Navigation, TrainFront } from "lucide-react";

import { formatPrice, type Venue } from "@/lib/venues";
import { formatLeg, type OnTheWayPoi, type RouteLegsSummary } from "@/lib/routeLegs";
import { journeyAddsTransit } from "@/lib/formatJourney";
import { routeStopPlaceLabels } from "@/lib/routeStops";
import type { CrawlJourneyLegSummary } from "@/components/map/useCrawlJourneys";
import { mapPlanDrinkPriceDescription, type MapPlanDrinkPresentation } from "@/lib/mapPlanDrinkPresentation";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import type { CategoryPriceIndexStatus } from "@/lib/mapExperienceLens";

type VenueSignals = Map<
  string,
  { hasPintDrops: boolean; dropCount?: number; latestContributorPrice: number | null }
>;

type RouteListProps = {
  route: Venue[];
  requestedIds?: readonly string[];
  onRemoveStop?: (id: string) => void;
  drinkPresentation?: MapPlanDrinkPresentation | null;
  drinkPrices?: ReadonlyMap<string, MapLensPrice> | null;
  drinkPriceStatus?: CategoryPriceIndexStatus;
  activeVenueId: string | undefined;
  venueSignals: VenueSignals;
  legSummary: RouteLegsSummary;
  onTheWayByLeg: Map<number, OnTheWayPoi[]>;
  journeyByToIndex?: Map<number, CrawlJourneyLegSummary>;
  onSelectVenue: (id: string) => void;
};

export default function RouteList({
  route,
  requestedIds,
  onRemoveStop,
  drinkPresentation,
  drinkPrices,
  drinkPriceStatus,
  activeVenueId,
  venueSignals,
  legSummary,
  onTheWayByLeg,
  journeyByToIndex,
  onSelectVenue,
}: RouteListProps) {
  // A place line per stop, widened only where two stops share a name (see
  // lib/routeStops.ts). London has several Queens Heads.
  const placeLabels = routeStopPlaceLabels(
    route.map((venue) => ({
      name: venue.name,
      address: venue.address,
      storyTag: venue.curation.storyTag,
      locality: venue.locality,
      primaryBorough: venue.primaryBorough,
      visibleBoroughs: venue.visibleBoroughs,
    })),
  );

  const byId = new Map(route.map((venue, index) => [venue.id, { venue, place: placeLabels[index] }]));
  const slots = requestedIds ?? route.map((venue) => venue.id);
  return (
    <ol className="routeList">
      {slots.map((id, index) => {
        const stop = byId.get(id);
        if (!stop) {
          return (
            <li key={id}>
              <button type="button" onClick={() => onRemoveStop?.(id)}>
                <span className="stopNumber">{index + 1}</span>
                <span>Pub details unavailable. Remove stop</span>
              </button>
            </li>
          );
        }
        const { venue, place } = stop;
        const signal = venueSignals.get(venue.id);
        const leg = legSummary.legs[index];
        const onTheWay = onTheWayByLeg.get(index) ?? [];
        // The card prints the leg FROM this stop, so its journey is keyed by the
        // stop that leg arrives at. Reading key `index` gave the card the
        // PREVIOUS leg's journey, and gave the first card none at all, so the
        // two times under one card were two different legs.
        //
        // The card already prints this leg's walk time. A walk-only TfL journey
        // is that same leg measured twice, so only a journey that uses another
        // mode earns a second line.
        const journey = journeyByToIndex?.get(index + 1);
        const transitJourney = journey && journeyAddsTransit(journey.modes) ? journey : null;
        return (
        <li key={venue.id} className={activeVenueId === venue.id ? "active" : ""}>
          <button
            type="button"
            onClick={() => onSelectVenue(venue.id)}
            aria-current={activeVenueId === venue.id ? "true" : undefined}
          >
            <span className="stopNumber">{index + 1}</span>
            <div>
              <strong>{venue.name}</strong>
              <p>
                {drinkPresentation
                  ? mapPlanDrinkPriceDescription(drinkPresentation, venue.id, drinkPrices, drinkPriceStatus)
                  : formatPrice(signal?.latestContributorPrice ?? venue.cheapestPrice)}
              </p>
              <small>{place}</small>
            </div>
          </button>
          <a
            className="routeStopDirections"
            href={`https://www.google.com/maps/dir/?api=1&destination=${venue.latitude},${venue.longitude}&travelmode=walking`}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Navigation size={14} aria-hidden="true" />
            <span>Directions</span>
          </a>
          {leg ? (
            <div className="routeLeg" aria-label={`Leg to ${leg.to.name}`}>
              <Footprints size={14} aria-hidden="true" />
              <span>{formatLeg(leg)}</span>
              {onTheWay.length > 0 ? (
                <p className="routeLegOnWay">
                  On the way: {onTheWay.map((m) => m.poi.name).join(", ")}
                </p>
              ) : null}
              {transitJourney ? (
                <p className="routeLegTransit" aria-label="TfL leg">
                  <TrainFront size={14} aria-hidden="true" />
                  <span>{transitJourney.summary}</span>
                </p>
              ) : null}
            </div>
          ) : null}
        </li>
        );
      })}
    </ol>
  );
}
