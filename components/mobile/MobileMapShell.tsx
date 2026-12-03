"use client";

import Link from "next/link";
import { useId, useLayoutEffect, useRef } from "react";
import { Ellipsis, GlassWater, LocateFixed, LocateOff, Route, Search, SlidersHorizontal, TrainFront, X } from "lucide-react";

import PubmaxxWordmark from "@/components/brand/PubmaxxWordmark";
import CitySwitcher from "@/components/map/CitySwitcher";
import { PalMapEdgeButton } from "@/components/nav/PalNavButton";
import YouAvatarLink from "@/components/nav/YouAvatarLink";
import { IconButton } from "@/components/ui/icon-button";
import { Sheet } from "@/components/ui/sheet";
import { buildFiltersChip, buildNearMeChip, buildTflCorner, type CornerUtilityModel, type PrimaryChipModel } from "@/lib/mapChromeTiers";
import type { MapPeekModel } from "@/lib/mapPeek";
import { CHOOSE_AREA_OPENING_HEADING, MAP_SHEET_TITLES, type MapOverlay, type MapSheetKind } from "@/lib/mobileShell";
import { planActivationPill } from "@/lib/planActivationPill";
import { DEFAULT_CITY_ID, type CityId } from "@/lib/cities";

import MapPeekSheet from "./MapPeekSheet";
import PalHopGate from "@/components/wild/PalHopGate";
import { MobileWildNightPreviewGate } from "@/components/wild/WildNightPreviewGate";
import { useWildMode } from "@/lib/useWildMode";

import "./mobileMapShell.css";

import { lazyPanel, MAP_CONTROLS_CHUNK_RELOAD_KEY, SEARCH_CHUNK_RELOAD_KEY } from "@/components/map/lazyPanel";
import type { MapSearchSuggestProps } from "@/components/map/MapSearchSuggest";

const MapSearchSuggest = lazyPanel(
  () => import("@/components/map/MapSearchSuggest"),
  "Search did not open. Check your signal.",
  null, SEARCH_CHUNK_RELOAD_KEY,
);

const CONTEXTUAL_SHEETS: readonly MapSheetKind[] = [
  "filters",
  "drink",
  "tfl",
  "tonight",
  "layers",
  "pub-pal",
  "moment",
  "near-me",
  "area",
  "choose-area",
];

/**
 * The map edge: Near me at the thumb, and TfL at the top ONLY while a tube
 * line is badly disrupted.
 *
 * Near me is a round FAB rather than a bar chip because that is what a map
 * reader already knows a locate control looks like, and because the one top
 * bar has no room left at 320px (design judgement 2026-08-01, finding 2.3).
 * Its state stays in the accessible name: "Near me", "Locating", "Nearby 12",
 * "Try near me".
 *
 * TfL is not a resting control (taste pass, 18 Oct 2026: nine controls floated
 * over the phone map). Its everyday home is the Transit tab of More map
 * controls, the same panel the TfL sheet shows. It comes back to the map edge
 * only with something urgent to say, because a closed or suspended line is
 * news a reader needs before they set out, not after they think to look.
 *
 * The Pub Pal's door rides one gap above Near me (captain, 1 Nov 2026, launch
 * plan decision 13). The Pal left the phone dock for the top bar, and this
 * map draws its own top bar, measured at five slots with no room for a sixth
 * (mobileMapShell.css), so the map's door stands where the floating create
 * button used to. A person whose Pal pill is on screen already has a door to
 * the Pal, so the CSS stands this one down beside the pill.
 */
function MapEdgeControls({
  tfl,
  tflOpen,
  onOpenTfl,
  nearMe,
  nearbyCount,
  onNearMe,
  palHop,
}: {
  tfl: CornerUtilityModel | null;
  tflOpen: boolean;
  onOpenTfl: () => void;
  nearMe: PrimaryChipModel;
  nearbyCount: number;
  onNearMe: () => void;
  /** Wild switch preview only (components/wild/PalHopGate.tsx): renders nothing while it is off. */
  palHop?: React.ReactNode;
}) {
  return (
    <div className="mobileMapUtilityCorner" aria-label="Map utilities">
      {tfl ? (
        <IconButton className="mobileMapTflButton" aria-label={tfl.ariaLabel} aria-expanded={tflOpen} onClick={onOpenTfl}>
          <TrainFront size={20} />
          {tfl.statusSuffix ? <span className="mobileMapCornerSuffix" aria-hidden="true">{tfl.statusSuffix}</span> : null}
          {tfl.badge ? <span className="mobileMapCornerBadge">{tfl.badge}</span> : null}
        </IconButton>
      ) : null}
      {palHop}
      <PalMapEdgeButton pathname="/map" />
      <button
        type="button"
        className="mobileMapLocateFab"
        aria-label={nearMe.label}
        aria-pressed={nearMe.pressed}
        disabled={nearMe.disabled}
        onClick={onNearMe}
      >
        <LocateFixed size={20} aria-hidden="true" />
        {nearMe.pressed && nearbyCount ? (
          <span className="mobileMapCornerBadge" aria-hidden="true">{nearbyCount}</span>
        ) : null}
      </button>
    </div>
  );
}

/**
 * Which sheet this shell should MOUNT, which is a narrower question than which
 * overlay is open. Above the phone breakpoint the portal is display:none, but a
 * mounted sheet still claims Escape on `window` and still captures and restores
 * focus, and CSS reaches neither - so a shell that does not own the lane mounts
 * nothing at all rather than mounting something invisible.
 */
function contextualSheetKind(
  overlay: MapOverlay,
  enabled: boolean,
  cityId: CityId,
): MapSheetKind | null {
  if (!enabled || (overlay === "tfl" && cityId !== "london")) return null;
  return CONTEXTUAL_SHEETS.includes(overlay as MapSheetKind)
    ? (overlay as MapSheetKind)
    : null;
}

/**
 * The TfL control the map edge paints: London's, and only while its badge has
 * something urgent to count. A routine, clear or unavailable feed rests in
 * More map controls, Transit.
 */
function tflEdgeForCity(
  cityId: CityId,
  status: "checking" | "clear" | "issues" | "unavailable",
  count: number,
  urgentCount: number,
): CornerUtilityModel | null {
  if (cityId !== "london") return null;
  const corner = buildTflCorner(status, count, urgentCount);
  return corner.badge ? corner : null;
}

/**
 * The sheets that open at full height; every other kind opens at half. An
 * area opens at half, so the place the reader asked for stays in view (#3358).
 */
const FULL_HEIGHT_SHEETS: readonly MapSheetKind[] = [
  "moment",
  "drink",
  "layers",
  "near-me",
  "choose-area",
];

/** Which body belongs to which sheet kind. Pal is the fall-through. */
function sheetBodyFor(
  kind: MapSheetKind | null,
  bodies: Partial<Record<MapSheetKind, React.ReactNode>> & {
    "pub-pal": React.ReactNode;
  },
): React.ReactNode {
  if (!kind) return bodies["pub-pal"];
  return kind in bodies ? bodies[kind] : bodies["pub-pal"];
}

/**
 * ONE docked lane under the one bar, holding the one chip the map owes a
 * reader: the drink the map is under, always named, because a map showing
 * cocktail prices must never look like the pint map and that choice may not be
 * buried two taps inside a refinement drawer.
 *
 * What's On used to take the right half of this row as a second chip. It is a
 * lens now, one row down in the Filters sheet, because the tab bar already
 * leads with Tonight and the map's resting budget is three layers (top bar,
 * this row, the bottom card).
 *
 * The row stops short of the published map-edge lane so TfL never swallows a
 * chip's taps (components/mobile/mobileMapShell.css).
 */
function MapChipRow({
  overlay,
  drinkLaneLabel,
  drinkLaneSelected,
  onOpen,
}: {
  overlay: MapOverlay;
  drinkLaneLabel: string;
  drinkLaneSelected: boolean;
  onOpen: (overlay: MapOverlay) => void;
}) {
  const drinkOpen = overlay === "drink";
  return (
    <div className="mobileMapChipRow">
      <button
        type="button"
        className={
          drinkOpen || drinkLaneSelected
            ? "mobileMapDrinkChip isActive"
            : "mobileMapDrinkChip"
        }
        aria-label={`Drink shown on the map: ${drinkLaneLabel}. Choose another drink`}
        aria-expanded={drinkOpen}
        aria-haspopup="dialog"
        onClick={() => onOpen("drink")}
      >
        <GlassWater size={16} aria-hidden="true" />
        <span className="mobileMapDrinkChipLabel">{drinkLaneLabel}</span>
      </button>
      <Link href="/nearby" prefetch={false} className="mobileMapDrinkChip">Nearby list</Link>
    </div>
  );
}

/**
 * The bottom card keeps its footprint through loading, empty and failed reads.
 * Without a peek model, the plan door stands alone. The card stays mounted
 * while something else covers the foot. The Plan door is absent, and the
 * map-edge column still reads the card's complete geometry.
 */
function MapFoot({
  peek,
  onPeekOpenVenue,
  onPeekOpenList,
  doorVisible,
  door,
}: {
  peek: MapPeekModel | null;
  onPeekOpenVenue?: (venueId: string) => void;
  onPeekOpenList?: () => void;
  doorVisible: boolean;
  door: React.ReactNode;
}) {
  if (peek && onPeekOpenVenue && onPeekOpenList) {
    return (
      <MapPeekSheet
        model={peek}
        onOpenVenue={onPeekOpenVenue}
        onOpenList={onPeekOpenList}
        covered={!doorVisible}
      >
        {doorVisible ? door : null}
      </MapPeekSheet>
    );
  }
  return doorVisible ? <>{door}</> : null;
}

/** The map foot yields to surfaces that occupy its lane. */
function planDoorIsVisible(
  overlay: MapOverlay,
  planOpen: boolean,
  venueListOpen: boolean,
  bandNoticeOpen: boolean,
): boolean {
  return overlay === "none" && !planOpen && !venueListOpen && !bandNoticeOpen;
}

function contextualSheetPresentation(kind: MapSheetKind | null, chooseAreaOpening: boolean) {
  const openingHeading = kind === "choose-area" && chooseAreaOpening ? CHOOSE_AREA_OPENING_HEADING : null;
  return {
    title: openingHeading?.title ?? (kind ? MAP_SHEET_TITLES[kind] ?? "Map controls" : "Map controls"),
    kicker: openingHeading?.kicker,
    initialSnap: kind && FULL_HEIGHT_SHEETS.includes(kind) ? "full" as const : "half" as const,
  };
}

export default function MobileMapShell({ cityId = DEFAULT_CITY_ID, cityLabel, limitedCoverage, overlay, onOverlayChange, backLabel, onBack, onHome, activeQuery, onClearQuery, onNearMe, nearMeStatus, nearMeError, onDismissNearMeError, nearbyCount, tflCount, tflUrgentCount = 0, tflStatus, peek = null, onPeekOpenVenue, onPeekOpenList, priceLabel, drinkFiltersActive, drinkLaneLabel, drinkLaneSelected, experienceFilterLabel, priceCapActive, zoneActive, savedOnlyActive = false, openNowActive, lastOrdersActive, beerGardenActive, outdoorSeatingActive, planOpen, planActive, planStopCount, walkRouteNote, fixedWalk, builtStopCount = 0, planInteractive, venueListOpen, bandNoticeOpen, onPlan, searchProps, searchContent, filtersContent, drinkContent, tflContent, tonightContent, layersContent, palContent, momentContent, nearMeContent, areaContent, chooseAreaContent, chooseAreaOpening = false, sheetsEnabled = true }: {
  cityId?: CityId;
  cityLabel: string;
  /** Base-pub-only arrival: omit city-guide controls that cannot answer here. */
  limitedCoverage: boolean;
  overlay: MapOverlay;
  onOverlayChange: (overlay: MapOverlay) => void;
  /**
   * The way out, shared with every other surface in the product. Back returns
   * to the sheet that opened this one; Home leaves them all for the map. Back
   * is null when this sheet opened over the map, where the two are the same
   * journey (components/ui/surface-nav.tsx).
   */
  backLabel: string | null;
  onBack: () => void;
  onHome: () => void;
  /** #395 R1: the live map search query (restored or typed), trimmed. Empty = no filter. */
  activeQuery: string;
  /** Clears the query and unfilters the map. */
  onClearQuery: () => void;
  onNearMe: () => void;
  nearMeStatus: "idle" | "requesting" | "ready" | "error";
  /** Why Near me could not place the reader. Null while it can, or has not run. */
  nearMeError: string | null;
  /** Clears that message, so the map is never left holding a stale reason. */
  onDismissNearMeError: () => void;
  nearbyCount: number;
  tflCount: number;
  /** Tube lines the reader should hear about first. The badge only ever shows these. */
  tflUrgentCount?: number;
  tflStatus: "checking" | "clear" | "issues" | "unavailable";
  priceLabel: string;
  drinkFiltersActive: boolean;
  /** The drink the map is under, as the lane chip prints it ("Pints"). */
  drinkLaneLabel: string;
  /** False for the resting pint lane, so the chip only marks a real choice. */
  drinkLaneSelected: boolean;
  experienceFilterLabel?: "no-alcohol view" | "food view";
  /** #329 zone lens counts as a filters refinement (its mobile home is the filters sheet). */
  zoneActive?: boolean;
  /** Saved only on the Filters sheet — same field as the desktop ControlRail. */
  savedOnlyActive?: boolean;
  /** Open now filter counts as a filters refinement when on. */
  openNowActive?: boolean;
  /** Last orders filter counts as a filters refinement when on. */
  lastOrdersActive?: boolean;
  beerGardenActive?: boolean;
  outdoorSeatingActive?: boolean;
  priceCapActive: boolean;
  planOpen: boolean;
  planActive: boolean;
  planStopCount: number;
  walkRouteNote?: string;
  fixedWalk?: boolean;
  /** Stops picked by hand on this map while no route is mapped yet. */
  builtStopCount?: number;
  planInteractive: boolean;
  /**
   * The bottom card's answer for the settled view. A null model leaves the
   * plan door alone. An open pub or story hides the mounted card through CSS
   * so the map-edge controls keep their positions.
   */
  peek?: MapPeekModel | null;
  /** Opens the pub the card names. */
  onPeekOpenVenue?: (venueId: string) => void;
  /** Opens List view, from the card's List control or an upward pull on it. */
  onPeekOpenList?: () => void;
  venueListOpen: boolean;
  bandNoticeOpen: boolean;
  onPlan: () => void;
  searchProps?: MapSearchSuggestProps | null;
  /** Legacy injection seam retained for isolated shell tests and callers. */
  searchContent?: React.ReactNode;
  filtersContent: React.ReactNode;
  /** The drink-lane picker body. Its own sheet, never a Filters section. */
  drinkContent: React.ReactNode;
  tflContent: React.ReactNode;
  tonightContent: React.ReactNode;
  layersContent: React.ReactNode;
  palContent: React.ReactNode;
  momentContent: React.ReactNode;
  nearMeContent: React.ReactNode;
  /** The Area sheet body (cheapest pints here + go somewhere else). */
  areaContent: React.ReactNode;
  /** First-visit choose-area picker (London neighbourhoods + other cities). */
  chooseAreaContent: React.ReactNode;
  /** The arrival card opened choose-area as the opening flow's area step. */
  chooseAreaOpening?: boolean;
  /**
   * Whether this shell owns the sheet lane. The portal is display:none above
   * the phone breakpoint, but a MOUNTED sheet still claims Escape on `window`
   * and still captures and restores focus, and CSS cannot reach either. Every
   * overlay used to be settable from phone chrome alone, so it never showed;
   * `choose-area` is the first one a desktop control opens, and there the phone
   * sheet answered the same Escape as the desktop dialog and sent the surface
   * trail Home behind it. One Escape, one level (lib/useDismissOnEscape.ts).
   */
  sheetsEnabled?: boolean;
}) {
  const walkRouteNoteId = useId();
  const chromeRef = useRef<HTMLDivElement>(null);
  const restoredSearch = useRef(false);
  const wild = useWildMode();
  useLayoutEffect(() => {
    if (!sheetsEnabled || restoredSearch.current) return;
    restoredSearch.current = true;
    try {
      if (sessionStorage.getItem(SEARCH_CHUNK_RELOAD_KEY) === location.href) onOverlayChange("search");
      else if (sessionStorage.getItem(MAP_CONTROLS_CHUNK_RELOAD_KEY) === location.href) onOverlayChange("layers");
    } catch { /* The map still works without session storage. */ }
  }, [onOverlayChange, sheetsEnabled]);
  useLayoutEffect(() => {
    const chrome = chromeRef.current;
    const shell = chrome?.closest<HTMLElement>(".appShell");
    if (!wild || !sheetsEnabled || !chrome || !shell) return;
    const property = "--wild-preview-map-chrome-h";
    const sync = () => {
      shell.style.setProperty(property, `${chrome.getBoundingClientRect().bottom - shell.getBoundingClientRect().top}px`);
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(chrome);
    return () => {
      observer.disconnect();
      shell.style.removeProperty(property);
    };
  }, [wild, sheetsEnabled, limitedCoverage]);

  // The glyph is half the claim. LocateFixed is this map's "you are here" mark
  // (the Near me chip wears it), so it may appear only when a granted location
  // sits inside the named area. Otherwise the chip wears the map itself.
  if (limitedCoverage) {
    // As `set` below: closing an open overlay steps back down the trail.
    const setLimitedOverlay = (next: MapOverlay) =>
      overlay === next ? onBack() : onOverlayChange(next);

    return (
      <div
        ref={chromeRef}
        className="mobileMapChrome"
        aria-label="Map controls"
      >
        <header className="mobileMapTopbar mobileMapTopbarLimited">
          <Link href="/?home=1" prefetch={false} className="mobileMapBrand" aria-label="Open PUBMAXX landing page">
            <PubmaxxWordmark />
          </Link>
          <CitySwitcher
            cityId={cityId}
            triggerLabel={cityLabel}
            className="citySwitcher--mobile"
            onUseMyLocation={onNearMe}
          />
          <IconButton
            aria-label="Search the map"
            aria-expanded={overlay === "search"}
            onClick={() => setLimitedOverlay("search")}
          >
            <Search size={20} />
          </IconButton>
        </header>
        {sheetsEnabled ? <MobileWildNightPreviewGate /> : null}
        {overlay === "search" ? (
          <div className="mobileMapSearchRow">
            {searchProps ? (
              <MapSearchSuggest {...searchProps} />
            ) : searchContent}
          </div>
        ) : null}
      </div>
    );
  }

  // Tapping an open overlay's own control closes it the way Escape does: one
  // step back down the surface trail, because every deliberate exit calls
  // back() or home() (components/map/pubmap/useMapSurfaceNavigation.ts).
  // Setting "none" alone left the closed surface on the trail, so the next
  // sheet offered "Back to Search" and the browser's first Back did nothing.
  const set = (next: MapOverlay) => (overlay === next ? onBack() : onOverlayChange(next));
  const nearMe = buildNearMeChip(nearMeStatus, nearbyCount);
  const filtersChip = buildFiltersChip({
    drinkFiltersActive,
    experienceLabel: experienceFilterLabel,
    priceCapActive,
    priceLabel,
    zoneActive,
    savedOnlyActive,
    openNowActive,
    lastOrdersActive,
    beerGardenActive,
    outdoorSeatingActive,
  });
  const tflOnMap = tflEdgeForCity(cityId, tflStatus, tflCount, tflUrgentCount);
  const planPill = planActivationPill({ planActive, planStopCount, builtStopCount, fixedWalk });
  const routeNote = builtStopCount === 0 ? walkRouteNote : undefined;
  const sheetKind = contextualSheetKind(overlay, sheetsEnabled, cityId);
  // The plan door and the bottom card it rides in stand down for everything
  // that takes the foot of the map: a sheet, the planner, List view, a story.
  const planDoorVisible = planDoorIsVisible(overlay, planOpen, venueListOpen, bandNoticeOpen);
  const planDoor = (
    <button
      type="button"
      className={`mobilePlanActivation${planPill.active ? " isActive" : ""}`}
      aria-label={planPill.label}
      aria-describedby={routeNote && planPill.small ? walkRouteNoteId : undefined}
      disabled={!planInteractive}
      onClick={onPlan}
    >
      <Route size={20} aria-hidden="true" />
      <span>
        <strong>{planPill.strong}</strong>
        {planPill.small ? <small id={routeNote ? walkRouteNoteId : undefined}>{routeNote ?? planPill.small}</small> : null}
      </span>
    </button>
  );
  const sheetContent = sheetBodyFor(sheetKind, {
    filters: filtersContent,
    drink: drinkContent,
    tfl: tflContent,
    tonight: tonightContent,
    layers: layersContent,
    moment: momentContent,
    "near-me": nearMeContent,
    area: areaContent,
    "choose-area": chooseAreaContent,
    "pub-pal": palContent,
  });
  const sheetPresentation = contextualSheetPresentation(sheetKind, chooseAreaOpening);

  return (
    <>
      <div ref={chromeRef} className="mobileMapChrome"
        aria-label="Map controls"
        data-plan-active={planPill.active ? "true" : undefined}
      >
        {/* ONE top bar (design judgement 2026-08-01, finding 2.3). The old
            chrome stacked three containers: this bar, a Near me / Tonight /
            Filters rail, and a full-width category row. The category toggles
            now live in the Filters sheet beside "Show me", Near me is a round
            map-edge FAB. Tonight's placement follows buildTonightChip in
            lib/mapChromeTiers.ts. Six slots is what 320px holds at the 44px tap
            floor, so the bar cannot grow again in silence. */}
        <header className="mobileMapTopbar">
          <Link href="/?home=1" prefetch={false} className="mobileMapBrand" aria-label="Open PUBMAXX landing page"><PubmaxxWordmark /></Link>
          <CitySwitcher
            cityId={cityId}
            triggerLabel={cityLabel}
            className="citySwitcher--mobile"
            onUseMyLocation={onNearMe}
            onOpenArea={() => set("choose-area")}
          />
          <IconButton aria-label="Search the map" aria-expanded={overlay === "search"} onClick={() => set("search")}><Search size={20} /></IconButton>
          <IconButton
            className="mobileMapFiltersButton"
            aria-label={filtersChip.ariaLabel}
            aria-expanded={overlay === "filters"}
            onClick={() => set("filters")}
          >
            <SlidersHorizontal size={20} />
            {/* The badge counts refinements. The accessible name already names
                them, so the glyph is decorative. */}
            {filtersChip.refinements ? (
              <span className="mobileMapTopbarBadge" aria-hidden="true">{filtersChip.refinements}</span>
            ) : null}
          </IconButton>
          <IconButton aria-label="More map controls" aria-expanded={overlay === "layers"} onClick={() => set("layers")}><Ellipsis size={20} /></IconButton>
          <YouAvatarLink signedInOnly />
        </header>
        {sheetsEnabled ? <MobileWildNightPreviewGate /> : null}

        {overlay === "search" ? (
          <div className="mobileMapSearchRow">
            {searchProps ? (
              <MapSearchSuggest {...searchProps} />
            ) : searchContent}
          </div>
        ) : null}
        {/* #395 R1 — active-search chip. When a query filters the map (restored
            session OR typed) and the search field is closed, surface it as a
            dismissible chip so the filter is never invisible. Tapping it clears
            the query and restores every pin. */}
        {overlay !== "search" && activeQuery ? (
          <div className="mobileMapQueryRow">
            <button
              type="button"
              className="mobileMapQueryChip"
              onClick={onClearQuery}
              aria-label={`Clear pub search: ${activeQuery}`}
            >
              <Search size={16} aria-hidden="true" />
              <span className="mobileMapQueryChipText">{activeQuery}</span>
              <X size={16} aria-hidden="true" className="mobileMapQueryChipDismiss" />
            </button>
          </div>
        ) : null}
        {overlay === "search" || (fixedWalk && planOpen && !drinkLaneSelected && !experienceFilterLabel) ? null : (
          <MapChipRow
            overlay={overlay}
            drinkLaneLabel={drinkLaneLabel}
            drinkLaneSelected={drinkLaneSelected}
            onOpen={set}
          />
        )}
      </div>
      {/* Near me failed. The control alone says "Try near me", which names no
          reason and offers no way on, so the reason docks under the one top
          bar, with the area picker one tap away. role="alert" announces it,
          the same as the desktop rail does. */}
      {overlay !== "search" && nearMeError ? (
        <div className="mobileMapNearMeAlert" role="alert">
          <LocateOff size={16} aria-hidden="true" />
          <p className="mobileMapNearMeAlertText">{nearMeError}</p>
          <button
            type="button"
            className="mobileMapNearMeAlertDismiss"
            aria-label="Dismiss the Near me message"
            onClick={onDismissNearMeError}
          >
            <X size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="mobileMapNearMeAlertArea"
            onClick={() => {
              onDismissNearMeError();
              onOverlayChange("choose-area");
            }}
          >
            Pick an area
          </button>
        </div>
      ) : null}
      {/* The map edge: Near me at the thumb, and TfL at the top only while a
          line is badly disrupted (its everyday home is More map controls,
          Transit). Near me is a round FAB rather than a bar chip because that
          is what a map reader already knows a locate control looks like, and
          because the bar has no room left at 320px. Its state stays in the
          accessible name ("Near me", "Locating", "Nearby 12", "Try near me"). */}
      {overlay !== "search" ? (
        <MapEdgeControls
          tfl={tflOnMap}
          tflOpen={overlay === "tfl"}
          onOpenTfl={() => set("tfl")}
          nearMe={nearMe}
          nearbyCount={nearbyCount}
          onNearMe={onNearMe}
          palHop={
            <PalHopGate
              placement="edge"
              cityId={cityId}
              onShowVenue={onPeekOpenVenue}
              peek={peek}
              drinkLaneSelected={drinkLaneSelected}
              experienceView={experienceFilterLabel}
            />
          }
        />
      ) : null}
      <MapFoot
        peek={peek}
        onPeekOpenVenue={onPeekOpenVenue}
        onPeekOpenList={onPeekOpenList}
        doorVisible={planDoorVisible}
        door={planDoor}
      />
      <Sheet kind={sheetKind} {...sheetPresentation} onClose={onHome} backLabel={backLabel} onBack={onBack}>{sheetContent}</Sheet>
    </>
  );
}
