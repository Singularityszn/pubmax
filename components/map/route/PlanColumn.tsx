"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronDown, Footprints, TrainFront, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import MapPlanHandoff from "@/components/map/route/MapPlanHandoff";
import PriceBadge, { PintPriceBadge } from "@/components/PriceBadge";
import type { CrawlJourneyLegSummary } from "@/components/map/useCrawlJourneys";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import type { CityId } from "@/lib/cities";
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import { currencyForVenueId } from "@/lib/formatGbp";
import { journeyAddsTransit } from "@/lib/formatJourney";
import type { CategoryPriceIndexStatus, MapLensPrice } from "@/lib/mapExperienceLens";
import { mapPlanDrinkPriceDescription, type MapPlanDrinkPresentation } from "@/lib/mapPlanDrinkPresentation";
import { routePriceLabel, routePriceTotals } from "@/lib/planRouteView";
import type { RouteLegsSummary } from "@/lib/routeLegs";
import { routeStopPlaceLabels } from "@/lib/routeStops";
import { venueBundlePrices } from "@/lib/venuePriceLane";
import { formatPrice, type Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";
import "@/components/map/route/planColumn.css";

export type PlanColumnHost = {
  zoneIndex: ZonePintIndex | null;
  crawl: CuratedCrawl | null;
  onRestoreStops: (ids: readonly string[], crawl: CuratedCrawl | null) => void;
  onAddPub: () => void;
  onShowRoutes?: () => void;
  cityId: CityId;
  nearby: { onPlan: () => void; loading: boolean; error: string | null };
};

type PlanColumnProps = {
  host: PlanColumnHost;
  route: Venue[];
  builtIds: string[];
  crawlName?: string;
  crawlBlurb?: string;
  priceNote: ReactNode;
  stopPrices: readonly (number | null)[];
  drinkPresentation: MapPlanDrinkPresentation | null;
  drinkPrices?: ReadonlyMap<string, MapLensPrice> | null;
  drinkPriceStatus: CategoryPriceIndexStatus;
  legSummary: RouteLegsSummary;
  journeyByToIndex?: Map<number, CrawlJourneyLegSummary>;
  onSelectVenue: (id: string) => void;
  onRemoveStop: (id: string) => void;
  /** The tools that stay behind "More options". */
  children: ReactNode;
};

type Removed = { name: string; before: string[]; after: string; crawl: CuratedCrawl | null };

function pubCount(count: number): string {
  return `${count} ${count === 1 ? "pub" : "pubs"}`;
}

/** The plan the reader builds on a wide screen, in the column the pub list stands in. */
export default function PlanColumn({
  host, route, builtIds, crawlName, crawlBlurb, priceNote, stopPrices, drinkPresentation, drinkPrices, drinkPriceStatus,
  legSummary, journeyByToIndex, onSelectVenue, onRemoveStop, children,
}: PlanColumnProps) {
  const [removed, setRemoved] = useState<Removed | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { headingRef.current?.focus({ preventScroll: true }); }, []);
  // The row that held the focus is gone, so Undo takes it.
  useEffect(() => { if (removed) undoRef.current?.focus({ preventScroll: true }); }, [removed]);

  const byId = new Map(route.map((venue, index) => [venue.id, index]));
  const complete = route.length === builtIds.length;
  const stopsKey = builtIds.join();
  const places = routeStopPlaceLabels(route.map((venue) => ({
    name: venue.name, address: venue.address, storyTag: venue.curation.storyTag, locality: venue.locality,
    primaryBorough: venue.primaryBorough, visibleBoroughs: venue.visibleBoroughs,
  })));
  const estimates = route.map((venue, index) => {
    const estimate = drinkPresentation || stopPrices[index] != null || currencyForVenueId(venue.id) === "EUR"
      ? null : venueBundlePrices(venue, host.zoneIndex).estimate;
    return estimate ? Math.round(estimate.priceGbp * 100) : null;
  });
  const cost = routePriceLabel(routePriceTotals(
    route.map((_, index) => stopPrices[index] ?? estimates[index]), builtIds.map((venueId) => ({ venueId })),
  ));
  const undo = removed?.after === stopsKey ? removed : null;

  function remove(id: string, name: string) {
    setRemoved({ name, before: builtIds, after: builtIds.filter((stop) => stop !== id).join(), crawl: host.crawl });
    onRemoveStop(id);
  }

  function clear() {
    setRemoved({ name: pubCount(builtIds.length), before: builtIds, after: "", crawl: host.crawl });
    host.onRestoreStops([], null);
  }

  function restore() {
    if (!undo) return;
    host.onRestoreStops(undo.before, undo.crawl);
    setRemoved(null);
    headingRef.current?.focus({ preventScroll: true });
  }

  function price(venue: Venue, index: number) {
    const pence = stopPrices[index];
    if (pence != null) {
      return drinkPresentation
        ? <PriceBadge>{formatPrice(pence / 100, currencyForVenueId(venue.id))}</PriceBadge>
        : <PintPriceBadge priceGbp={pence / 100} venueId={venue.id} place={venue} />;
    }
    const estimate = estimates[index];
    return estimate == null ? null : <strong className="planColumnEstimate">{formatPrice(estimate / 100)}</strong>;
  }

  const nearby = (
    <>
      <Button type="button" variant="secondary" aria-disabled={host.nearby.loading || undefined}
        onClick={host.nearby.loading ? undefined : host.nearby.onPlan}>
        {host.nearby.loading ? "Finding your location…" : "Plan a night at the pubs nearest to me"}
      </Button>
      {host.nearby.error ? <p role="alert">{host.nearby.error}</p> : null}
    </>
  );

  return (
    <section className="planColumn" aria-labelledby="plan-column-title">
      <header className="planColumnHead">
        <h2 id="plan-column-title" ref={headingRef} tabIndex={-1}>{crawlName ?? (drinkPresentation ? `${drinkPresentation.label} plan` : "Your plan")}</h2>
        {builtIds.length ? (
          <p className="planColumnFacts">
            <span>{pubCount(builtIds.length)}</span>
            {complete && cost ? <span>{cost}</span> : null}
            {complete && legSummary.legs.length ? <span>{legSummary.totalMinutes} min {legSummary.pace}</span> : null}
          </p>
        ) : null}
        {crawlBlurb ? <p className="planColumnBlurb">{crawlBlurb}</p> : null}
        {drinkPresentation && priceNote ? <p className="planColumnBlurb" role="status">{priceNote}</p> : null}
      </header>

      {builtIds.length ? (
        <ol className="planColumnStops">
          {builtIds.map((id, index) => {
            const at = byId.get(id);
            const venue = at === undefined ? undefined : route[at];
            const leg = at === undefined ? undefined : legSummary.legs[at];
            const journey = at === undefined ? undefined : journeyByToIndex?.get(at + 1);
            return (
              <li key={id} className="planColumnStop">
                <span className="planColumnNumber" aria-hidden="true">{index + 1}</span>
                {venue && at !== undefined ? (
                  <button type="button" className="planColumnPub" onClick={() => onSelectVenue(venue.id)}>
                    <span className="planColumnName">{venue.name}</span>
                    <span className="planColumnPlace">{places[at]}</span>
                    {drinkPresentation && stopPrices[at] == null ? (
                      <span className="planColumnPlace">{mapPlanDrinkPriceDescription(drinkPresentation, venue.id, drinkPrices, drinkPriceStatus)}</span>
                    ) : null}
                  </button>
                ) : <span className="planColumnPub planColumnPlace">Pub details unavailable</span>}
                {venue && at !== undefined ? price(venue, at) : null}
                <IconButton type="button" variant="ghost" className="planColumnRemove" aria-label={`Remove ${venue?.name ?? `stop ${index + 1}`}`}
                  onClick={() => remove(id, venue?.name ?? `stop ${index + 1}`)}>
                  <X size={ICON_SIZE.control} aria-hidden="true" />
                </IconButton>
                {leg ? (
                  <p className="planColumnLeg">
                    <Footprints size={14} aria-hidden="true" />
                    <span>{leg.minutes} min {leg.pace}</span>
                    {journey && journeyAddsTransit(journey.modes) ? (
                      <span className="planColumnTransit"><TrainFront size={14} aria-hidden="true" /> {journey.summary}</span>
                    ) : null}
                    <a
                      href={`https://www.google.com/maps/dir/?api=1&origin=${leg.from.latitude},${leg.from.longitude}&destination=${leg.to.latitude},${leg.to.longitude}&travelmode=walking`}
                      target="_blank" rel="noopener noreferrer" aria-label={`Directions to ${leg.to.name}`}
                    >
                      Directions
                    </a>
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}

      {undo ? (
        <div className="planColumnRemoved">
          <span role="status">Removed {undo.name}</span>
          <Button ref={undoRef} type="button" variant="ghost" onClick={restore}>Undo</Button>
        </div>
      ) : null}

      {builtIds.length ? null : (
        <div className="planColumnEmpty">
          <p>Open a pub and choose Add to plan.</p>
          <Button type="button" onClick={host.onAddPub}>Pick a pub</Button>
          {nearby}
        </div>
      )}

      {builtIds.length ? (
        <MapPlanHandoff route={route} builtIds={builtIds} cityId={host.cityId}
          drink={drinkPresentation}>
          <Button type="button" variant="ghost" onClick={host.onAddPub}>Add another pub</Button>
        </MapPlanHandoff>
      ) : null}

      <details className="planColumnMore">
        <summary>More options <ChevronDown size={16} aria-hidden="true" /></summary>
        <div className="planColumnTools">
          {host.onShowRoutes ? <Button type="button" variant="secondary" onClick={host.onShowRoutes}>See suggested routes</Button> : null}
          {builtIds.length ? (
            <>
              {nearby}
              {children}
              <Button type="button" variant="ghost" onClick={clear}>Remove all pubs</Button>
            </>
          ) : null}
        </div>
      </details>
    </section>
  );
}
