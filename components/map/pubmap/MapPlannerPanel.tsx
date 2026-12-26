"use client";

import dynamic from "next/dynamic";
import { MapPinned } from "lucide-react";
import { Fragment, type ComponentProps, type ReactNode } from "react";

import type { PlanColumnHost } from "@/components/map/route/PlanColumn";
import CuratedWalkPanel from "@/components/map/route/CuratedWalkPanel";
import { MobileWalkEntries } from "@/components/plan/MobilePlanEntry";
import { DEFAULT_CITY_ID } from "@/lib/cities";
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import type { NightAreaSlug } from "@/lib/nightAreas";
import { phonePlannerOrder, plannerDefaultDrinkSelection } from "@/lib/pubMap";
import { applyDrinkLane } from "@/lib/drinkLanes";
import { planDrinkCategoryForAltStyle } from "@/lib/mapPlanDrinkPresentation";
import type { Filters, Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

const MobilePlanActivation = dynamic(
  () => import("@/components/plan/MobilePlanActivation").then((m) => m.MobilePlanActivation),
  { ssr: false },
);
const ControlRail = dynamic(() => import("@/components/map/ControlRail"), { ssr: false });
const RoutePanel = dynamic(() => import("@/components/map/RoutePanel"), { ssr: false });

type MapPlannerPanelProps = {
  open: boolean;
  areaPending: boolean;
  mobileViewport: boolean;
  isLondon: boolean;
  activeCrawl: CuratedCrawl | null;
  selectedVenue: Venue | null | undefined;
  selectedWalkStopId: string;
  experienceLens: Parameters<typeof plannerDefaultDrinkSelection>[0];
  filters: Filters;
  phonePlanArea: { slug: NightAreaSlug } | null;
  mapDisplayName: string;
  onExit: () => void;
  phone: Omit<ComponentProps<typeof MobilePlanActivation>, "initialNightArea" | "defaultDrinkSelection" | "currentRoute"> &
    ComponentProps<typeof MobileWalkEntries>;
  controls: ComponentProps<typeof ControlRail>;
  panel: Omit<ComponentProps<typeof RoutePanel>, "activeVenueId" | "crawlBlurb" | "crawlName" | "crawlId" | "stopsFirst" | "column"> & {
    onClearWalk: () => void;
    titleInSheet: boolean;
    zoneIndex: ZonePintIndex | null;
    selectedWalkStopToken: number;
  };
  /** Set while a wide screen shows the reader's own plan in the list column. */
  column?: Omit<PlanColumnHost, "crawl" | "zoneIndex" | "cityId" | "nearby">;
  children: ReactNode;
};

export default function MapPlannerPanel({
  open, areaPending, mobileViewport, isLondon, activeCrawl, selectedVenue, selectedWalkStopId,
  experienceLens, filters, phonePlanArea, mapDisplayName, onExit, phone, controls, panel, column, children,
}: MapPlannerPanelProps) {
  if (!open) return null;
  if (activeCrawl?.walk) {
    return (
      <CuratedWalkPanel
        crawl={activeCrawl}
        walk={activeCrawl.walk}
        venues={panel.filteredVenues}
        venueSignals={panel.venueSignals}
        zoneIndex={panel.zoneIndex}
        mapped={panel.routeMapped}
        onMap={panel.onMapRoute}
        onHide={panel.onHideRoute}
        onSelectStop={panel.onSelectVenue}
        selectedStopId={selectedWalkStopId || selectedVenue?.id}
        selectedStopToken={panel.selectedWalkStopToken}
        titleInSheet={panel.titleInSheet}
        onClear={panel.onClearWalk}
      />
    );
  }
  const plannerDrinkSelection = experienceLens === "all" ? filters : undefined;
  const { crawls, onLoadCrawl, ...form } = phone;
  // Generation moves this form below the route. Preserve the request and its answer.
  const phoneDescribeForm = mobileViewport && isLondon && panel.cityDisplayName !== null ? (
    <Fragment key={form.cityId}>
      <MobileWalkEntries crawls={crawls} onLoadCrawl={onLoadCrawl} />
      <MobilePlanActivation
        {...form}
        currentRoute={{
          stopIds: panel.mode === "build" ? panel.builtIds : [],
          style: panel.altStyle,
          drink: panel.drinkSelection,
        }}
        initialNightArea={phonePlanArea?.slug ?? null}
        defaultDrinkSelection={plannerDefaultDrinkSelection(experienceLens, plannerDrinkSelection)}
      />
    </Fragment>
  ) : null;
  const builtCrawlLeads = phonePlannerOrder({
    mobileViewport, mode: panel.mode, builtCount: panel.builtIds.length,
  }) === "build-first";
  const [plannerHead, plannerFoot] = builtCrawlLeads
    ? [null, phoneDescribeForm]
    : [phoneDescribeForm, null];
  const onAltStyleChange = (style: ComponentProps<typeof RoutePanel>["altStyle"]) => {
    panel.onAltStyleChange(style);
    const category = planDrinkCategoryForAltStyle(style);
    if (category) controls.onFiltersChange(applyDrinkLane(filters, category, { clearRefinements: true }));
  };

  return (
    <>
      {plannerHead}
      {!mobileViewport && !column ? (
        <>
          <button type="button" className="plannerMapButton" onClick={onExit}>
            <MapPinned size={16} aria-hidden="true" />
            View {mapDisplayName} map
          </button>
          {panel.cityDisplayName !== null ? <ControlRail {...controls} /> : null}
        </>
      ) : null}
      {areaPending && panel.mode === "suggest" && panel.route.length === 0 ? (
        <p className="description muted" role="status">Finding pubs for your route…</p>
      ) : <RoutePanel
        {...panel}
        searchQuery={filters.query}
        onAltStyleChange={onAltStyleChange}
        activeVenueId={selectedVenue?.id}
        crawlBlurb={activeCrawl?.blurb}
        crawlName={activeCrawl?.name}
        crawlId={activeCrawl?.id}
        stopsFirst={builtCrawlLeads}
        column={column && {
          ...column, onShowRoutes: panel.cityDisplayName === null ? undefined : column.onShowRoutes,
          crawl: activeCrawl, zoneIndex: panel.zoneIndex, cityId: controls.cityId ?? DEFAULT_CITY_ID,
          nearby: { onPlan: controls.onNearbyCrawl, loading: controls.nearbyLoading, error: controls.nearbyError },
        }}
      >
        {children}
      </RoutePanel>}
      {plannerFoot}
    </>
  );
}
