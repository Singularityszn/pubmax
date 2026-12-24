"use client";
import { LiveMapFrame } from "@/components/map/pubmap/LiveMapFrame";
import { useLiveMap, type LiveMapModel } from "@/components/map/pubmap/useLiveMap";
import type { MapEntry } from "@/components/map/pubmap/useMapSession";
import { loadMobileMapShell } from "@/components/map/pubmap/loadMobileMapShell";
import { readSavedVenueIds, currentSearch, isMobileViewport, type UserLocation } from "@/components/map/pubmap/mapSessionSupport";
import { activeMapDrinkChip, isPintsChipPressed, pickMapDrinkChip } from "@/lib/mapDrinkChips";
import { boundsForOpeningView } from "@/lib/mapOpeningBounds";
import { nextCameraRequestToken } from "@/lib/cameraIntent";
import { useBuiltRouteHydration } from "@/components/map/pubmap/useBuiltRouteHydration";
import { useNearMeRequests, type PendingNearMeRequest } from "@/components/map/pubmap/useNearMeRequests";
import { useTypedSearchCamera } from "@/components/map/pubmap/useTypedSearchCamera";

import { useMapSearchView } from "@/components/map/pubmap/useMapSearchView";

import { resetMapRefinements } from "@/lib/mapFilterReset";
import { mapDrinkCoverage } from "@/lib/drinkCoverage";
import { findBrand } from "@/lib/drinkBrands";
import { WALKABLE_RADIUS_KM } from "@/lib/nearMeAnswer";

import { CalendarClock, ChevronRight, Compass, List, MapPinned, Navigation2, ShieldCheck } from "lucide-react";
import { favoriteBeerForMapPrice } from "@/lib/beers";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useSunChaserEnabled } from "@/components/map/sunChaser/sunChaserStore";
import { LandmarkStoryBody, LandmarkStoryHead, LogIntentFallback, MapPlannerPanel, VenuePeekPintPrice, warmIntentPanels, warmVenueOnIntent } from "@/components/map/pubmap/intentPanels";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import MapLiveOverlays from "@/components/map/liveOverlays/MapLiveOverlays";
import { DesktopMapSplitShell, buildDesktopLayersPriceFilter } from "@/components/desktop/DesktopMapSplitShell";
import { lazyPanel, MAP_CONTROLS_CHUNK_RELOAD_KEY } from "@/components/map/lazyPanel";
import MapPintDropsUnavailable from "@/components/map/MapPintDropsUnavailable";
import "@/components/map/venueSheet.css";
import "@/components/map/mapBannerStaging.css";
import "@/components/map/ukPlaceArrivalBanner.css";
import "@/components/map/mapToolbar.css";
const PubPalMascot = dynamic(
  () => import("@/components/pal/PubPalMascot").then((m) => m.PubPalMascot),
  { ssr: false },
);
const ThemeToggle = dynamic(() => import("@/components/ThemeToggle"), { ssr: false });
// The list beside the map lays out the stage, so its sheet loads with the map.
import "@/components/map/mapSplitList.css";
const UkPlaceArrivalBanner = dynamic(
  () => import("@/components/map/UkPlaceArrivalBanner"),
  { ssr: false },
);
const UkNationalBrowseBanner = dynamic(
  () => import("@/components/map/UkNationalBrowseBanner"),
  { ssr: false },
);

import {
type Venue
} from "@/lib/venues";
import { hasPintPriceCap } from "@/lib/pintPriceCapValue";
import {
venueBundlePrices,
venuePriceLane, venuePriceLanePintGbp,
venueSourcedPrice,
} from "@/lib/venuePriceLane";
import { dropLaneInputsFor } from "@/lib/pintTrust";
import { PINT_COMPASS_DOOR_NAME, PINT_COMPASS_HREF, PINT_COMPASS_LABEL } from "@/lib/pintCompassDoor";
import MapPriceLogDoor from "@/components/map/MapPriceLogDoor";
import { PLAN_HEADING } from "@/lib/planCopy";
import { isMapSearchField, TYPED_SEARCH_MIN_QUERY } from "@/lib/mapSearchCamera";
import {
filterMapVenues, createMemberStabilizer
} from "@/lib/filterMapVenues";
import { crawlVenueIdsNear, noCrawlNearCopy } from "@/lib/nearby";
import { nearMeMapResult } from "@/lib/nearMeMapFrame";
import {
buildLondonRestaurantListModel,
buildUkBasePubListModel
} from "@/lib/mapVenueList";
import { usesDrinkPriceList } from "@/lib/mapDrinkList";
import type { MapPriceArea } from "@/lib/mapPriceAreas";
import { PIN_MIN_ZOOM } from "@/components/map/canvas/pinZoom";
import { focusMapSplitList, splitListShown } from "@/lib/mapSplitListFocus";
import { logPickerStateOf, mobileShellIsReady, mapSurfaceOverlay, mapSurfaceStateOf, transition as mapSurfaceTransition, type MapSurfaceEvent, type MapSurfaceRetirement, type MapSurfaceState as VisibleMapSurface } from "@/lib/mapSurfaceState";
import { readStrictModalFocusTrap, useFocusTrap } from "@/lib/useFocusTrap";
import SpringDrawer from "@/components/map/SpringDrawer";
import { Sheet } from "@/components/ui/sheet";
import { useMobileTflStatus } from "@/components/mobile/useMobileTflStatus";
import MapLensChips from "@/components/mobile/MapLensChips";
import { Button } from "@/components/ui/button";
import type { GeneratedMobilePlan } from "@/components/plan/MobilePlanActivation";
import {
SAVED_ONLY_ARIA_LABEL,
SAVED_ONLY_EMPTY_NOTE,
} from "@/lib/savedOnlyFilter";
import { useTonightLaneCue } from "@/components/map/usePersonaTonight";
import { londonWeatherCovers } from "@/lib/weatherAreaCoords";
import type { WhatsOnKind } from "@/lib/whatsOn";
import { findPersonaByIdAsync, personaHighlightsPubs, loadPersonaDrinksModule } from "@/lib/personaDrinks.async";
import type { PersonaDrink } from "@/lib/personaDrinks";
const SiteNav = dynamic(() => import("@/components/nav/SiteNav"), {
  ssr: false,
});

const MobileMapShell = dynamic(loadMobileMapShell, { ssr: false });
const PintRoulette = dynamic(() => import("@/components/map/pintRoulette/PintRoulette"), { ssr: false });
const PhoneDrinkSheet = dynamic(() => import("@/components/map/PhoneDrinkSheet"), { ssr: false });
const DrinkShapeChips = dynamic(() => import("@/components/map/DrinkShapeChips"), {
  ssr: false,
});
// A PHONE SHEET KEEPS ITS HEIGHT WHILE ITS BODY'S CHUNK LOADS. The phone sheet
// is as tall as its content, up to its snap cap (mobileMapShell.css). The Key
// and Layers tabs are made of the lazy panels below, so the sheet opened at
// 158px (its header and tab row only) and grew to its 704px cap when the
// chunks landed, half a second to three seconds later (390x844, production
// build). The tab row went with the sheet's top edge, from the bottom of the
// screen to the top. A tap pressed on Layers in that window was released on
// the panel behind it, so the tab never changed (layout shard 2, PR #2471).
// While a panel loads, this placeholder asks for more than the cap, so the
// sheet sits at its resting height from its first frame. It is the venue
// sheet's skeleton reservation (`.venueSheetSkeleton`), without the shimmer.
// Outside the phone sheet (the desktop Layers popover) it is not drawn.
function MoreSheetPanelReserve() {
  return <div className="mobileSheetPanelReserve" aria-hidden="true" />;
}
const MapKey = lazyPanel(() => import("@/components/map/MapKey"), "The map key could not load.", <MoreSheetPanelReserve />, MAP_CONTROLS_CHUNK_RELOAD_KEY);
const MapCredits = lazyPanel(() => import("@/components/map/MapCredits"), "Map credits could not load.", <MoreSheetPanelReserve />, MAP_CONTROLS_CHUNK_RELOAD_KEY);

const MapExperienceLensControl = dynamic(
  () => import("@/components/map/MapExperienceLens"),
  { ssr: false },
);
const FavoritePintPicker = dynamic(() => import("@/components/map/FavoritePintPicker"), {
  ssr: false,
});
const MobileMapFilters = dynamic(() => import("@/components/map/MobileMapFilters"), { ssr: false });
const MobilePriceChoices = dynamic(() => import("@/components/map/MobilePriceChoices"), {
  ssr: false,
});
const PersonaLensPicker = dynamic(() => import("@/components/map/PersonaLensPicker"), {
  ssr: false,
});
const PersonaLensCard = dynamic(() => import("@/components/map/PersonaLensCard"), {
  ssr: false,
});
// Holds the More sheet at its cap while it loads; see MoreSheetPanelReserve.
const MapLayersControl = dynamic(() => import("@/components/map/MapLayersControl"), {
  ssr: false,
  loading: MoreSheetPanelReserve,
});
const TonightArcChips = dynamic(() => import("@/components/map/TonightArcChips"), {
  ssr: false,
});
const MobileTflPanel = dynamic(() => import("@/components/mobile/MobileTflPanel"), {
  ssr: false,
});
// Perf (mobile map budget): the planner rail/route panel, venue inspector,
// mobile plan activation, and the desktop-only map chrome below are NOT on the
// first mobile map paint — the planner and inspector only mount after a user
// opens them (planningOpen / detailOpen), and the desktop chrome never mounts
// on a phone viewport at all. Statically importing them fused their JS into the
// eager map chunk that must parse before the WebGL canvas can mount. Loading
// them via next/dynamic (ssr:false — the whole PubMap tree is already client
// only) splits each into its own lazy chunk fetched on demand, so a cold mobile
// /map load ships materially less JS to parse before first tile paint.
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import type { VenueTabRequest } from "@/lib/venueInspectorTabs";
import type { UkBaseRestoreFailure } from "@/components/map/pubmap/useUkBaseStreaming";
import VenueSheetSkeleton from "@/components/map/VenueSheetSkeleton";
import VenueInspector from "@/components/map/LazyVenueInspector";
import { PriceEditorScope } from "@/components/map/inspector/PriceEditorHandoff";
import { useCrawlJourneys } from "@/components/map/useCrawlJourneys";
import { useTonightOpportunities } from "@/components/map/useTonightOpportunities";
import { useWhatsOnTonight } from "@/components/map/useWhatsOnTonight";
import type { LocationRequestStatus } from "@/components/map/VenueGettingThere";
import { trackEvent } from "@/lib/analytics";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { mapPriceLegend } from "@/lib/mapPriceLegend";
import { priceBandAreasInView } from "@/lib/priceBand";
import { useSheetDrag } from "@/components/map/useSheetDrag";
import {
revealForm,
venueRevealPrefersReducedMotion,
VENUE_REVEAL_CINEMA_MS,
} from "@/lib/sheetSnap";
import type { VenueRevealRequest } from "@/lib/venueReveal";
import { useSelParamSync } from "@/components/map/pubmap/useSelParamSync";
import { useMapQueryResults } from "@/components/map/pubmap/useMapQueryResults";
import { useMapKeyboardShortcuts } from "@/components/map/pubmap/useMapKeyboardShortcuts";
import { useLandmarkJourney } from "@/components/map/pubmap/useLandmarkJourney";
import { useLogIntent } from "@/components/map/pubmap/useLogIntent";
import { useVenueRevealPriceView } from "@/components/map/pubmap/useVenueRevealPriceView";
import { useLogPickerLocation } from "@/components/map/pubmap/useLogPickerLocation";
import { useLogIntentRevealScope } from "@/components/map/pubmap/useLogIntentRevealScope";
import { curatedPlannerTitle, curatedWalkSheetProps } from "@/lib/curatedWalk";
import { PlannerDrawerHeader } from "@/components/map/route/PlannerDrawerHeader";
import { useCuratedWalkFocus } from "@/components/map/route/useCuratedWalkFocus";
import { MappedRouteChip, showMappedRouteChip } from "@/components/map/pubmap/MappedRouteChip";
import { BandOnboardingChip } from "@/components/map/pubmap/BandOnboardingChip";
import { useNearMeNotice } from "@/components/map/pubmap/useNearMeNotice";
import { useReplaceRouteQuestion } from "@/components/map/pubmap/useReplaceRouteQuestion";
import { useActivePlanPalNextStop, useActivePlanRoute } from "@/components/map/pubmap/useActivePlanRoute";
import { useCrewPals } from "@/components/map/pubmap/useCrewPals";
import { useActiveCuratedCrawl, useMapPlanCoordinator, useMapPlanPresentation } from "@/components/map/pubmap/useMapPlanCoordinator";
import { useCuratedCrawlHydration } from "@/components/map/pubmap/useCuratedCrawlHydration";
import type { CuratedCrawlHydration } from "@/lib/mapSeedCrawl";
import { planStopsToRouteVenues } from "@/lib/activePlanRoute";
import { explicitBeerForStops, seedCrawlState, useCrawlUrlSync } from "@/components/map/useCrawlUrl";
import { encodeDrinkLensSearch, unpricedPlanDrink, type AltCrawlStyle } from "@/lib/crawlUrl";
import {
clearFavoritePint, setFavoritePint as persistFavoritePint
} from "@/lib/favoritePint";
import { notifyCheapPintPingQualified } from "@/lib/cheapPintPingQualifyClient";
import { loadVenueAliasMaps } from "@/lib/venueAliasMap";
import {
type MapBounds
} from "@/lib/slimShards";
import { useSuggestedRoute } from "@/components/map/pubmap/useSuggestedRoute";
import { getCity, type CityId } from "@/lib/cities";
import type { ThingsToDoOpportunity } from "@/lib/citymcp/client";
import { formatSelectionHint, isPairedPint } from "@/lib/mapSelectionHistory";
import {
isUkBaseId,
type UkBasePub
} from "@/lib/ukBasePubs";
import {
useReleaseLondonVenueSelection
} from "@/components/map/useCoffeePilotCafes";
import { useLondonRestaurants, useStableRestaurantList } from "@/components/map/useLondonRestaurants";
import { useFilteredLondonRestaurants } from "@/components/map/useFilteredLondonRestaurants";
import { useLondonFoodSelection } from "@/components/map/useLondonFoodPlaces";
import { coffeePilotLensStatus } from "@/lib/coffeePilot";
import { AreaSheetWait, ChooseAreaDesktopDialog } from "@/components/map/AreaSheetFrame";
import { useChooseDestination } from "@/components/map/useChooseDestination";
import type { MapSearchSuggestProps } from "@/components/map/MapSearchSuggest";
import type { PlaceSuggestion } from "@/lib/mapSearchSuggest";
import { haversineKm } from "@/lib/haversine";
import {
buildLogNearbyCandidates, logNearbyDataReady, resolveLogNearbyOrigin,
LOG_NEARBY_MAX_KM
} from "@/lib/mapLogIntent";
import {
browserPrefersReducedMotion,
requestLogIntentReveal,
} from "@/lib/logIntentReveal";
import { useSelectedVenueDetail } from "@/components/map/pubmap/useSelectedVenueDetail";
import SavedVenueNote from "@/components/map/SavedVenueNote";
import {
createMapResumeWriter, isPersistableMapResumeViewport, scheduleMapResumeWrite
} from "@/lib/mapResume";
import { latchMapReaderLocationWatch } from "@/lib/mapReaderPosition";
import { FairPintMapBridge, OpenFairPint } from "@/components/map/fairpint/FairPintBridge";
import { supportsFairPint } from "@/lib/fairPint";
import { mapAmbientBannersVisible, pickMapSurfaceToast } from "@/lib/mapSurfaceChrome";
import MapSearchEmptyState from "@/components/map/MapSearchEmptyState";
import { ClosedStopsNotice, MarkSpotPrompt, SelectionNotice } from "@/components/map/MapNotices";
import { requestCurrentPosition } from "@/lib/mapLocationExposure";
import { useMapQueryArrival, useNamedMapAreaArrival } from "@/components/map/useMapOpeningArrival";
import { usePhoneCompare } from "@/components/map/pubmap/usePhoneCompare";
import VenueCompareDrink, { compareDrinkFor, type CompareDrink } from "@/components/map/VenueCompareDrink";
import PourBudgetFilterChip from "@/components/map/PourBudgetFilterChip";
import { markPalRouteActivation } from "@/lib/pubPal";
import {
experienceLensSummary, parseMapExperienceLensParam, MAP_EXPERIENCE_LENS_URL_PARAM, type MapExperienceLens as MapExperienceLensValue
} from "@/lib/mapExperienceLens";
import {
spoonsValueReadForToggle
} from "@/lib/spoonsValue";
import {
applyDrinkLane, drinkSelectionChanged, filtersForPintBrand, filtersForLinkedPlan,
DEFAULT_DRINK_LANE, activeMapDrinkPick, applyMapDrinkPick, mapDrinkPickLane, mapDrinkPickOption, type MapDrinkPick,
drinkLaneLabel,
venueDrinkPriceView
} from "@/lib/drinkLanes";
import { searchMovesCamera, withoutSearchDrinkWords } from "@/lib/mapSearchView";
import {
bandChipHasResolvedBand,
bandChipDismissedKey,
shouldShowBandOnboardingChip,
shouldShowCuratedOnboarding,
} from "@/lib/bandOnboardingChip";
import { hasSeenTour } from "@/lib/firstRunTour";
import {
locationAllowsInterruptivePrompt,
subscribePromptBudget,
} from "@/lib/promptBudget";
import {
readMapChosenArea,
rememberMapChosenAreaSelection,
subscribeMapChosenArea,
} from "@/lib/mapChosenArea";
import {
nextAreaCameraFocus
} from "@/lib/mapCameraFocus";
import { dismissMapFirstVisitArrivalOnMapUse } from "@/lib/mapFirstVisitArrival";
import {
areaElsewhereOptions,
areaSheetOpenDelay,
areaClaimedByViewport,
rememberedAreaNamesView,
areaUnderCentre,
planAreaSelect,
type AreaDistanceFrom,
type AreaElsewhereOption,
} from "@/lib/areaButton";
import { saveMapSession } from "@/lib/mapReturnOpening";
import type { AreaSheetPlaceFocus } from "@/components/map/AreaSheet";
import { parseLocalityGazetteer, type Locality } from "@/lib/localities";
import type { MapSearchAreaOption } from "@/lib/mapSearchSuggest";
import { getNightArea, getNightAreasForCity, nearestNightAreaForViewport, nearestRouteReadyNightArea, nightAreaForMapQuery, type NightArea } from "@/lib/nightAreas";
import { clearPlannerHandoff, desktopHandoffMoves, readPlannerHandoff } from "@/lib/onboardingFlow";
import { ONBOARDING_DISMISSED_KEY } from "@/lib/onboardingDismissal";
import {
defaultVenueKindVisibility, hasSavedPubVenue,
hiddenVenueKindCount,
isPubVenue, isPublicRankablePub,
type VenueKindVisibility
} from "@/lib/venueKindFilters";
import { venueSheetLabels } from "@/lib/venueSheetLabels";
import {
MAP_SHEET_TITLES,
type MobileShellState,
type MapOverlay
} from "@/lib/mobileShell";
import {
EMPTY_MAP_SURFACE_STATE,
useMapSurfaceNavigation,
useMapSurfaceState,
type MapSurfaceId,
type MapSurfaceState,
} from "@/components/map/pubmap/useMapSurfaceNavigation";
import SurfaceNav from "@/components/ui/surface-nav";
import { useEarlyVenueSelection } from "@/components/map/useEarlyVenueSelection";
import { nearestStoryPubs } from "@/lib/landmarkVenueProximity";
import { landmarkAreaLine, nightAreaContaining } from "@/lib/landmarkArea";
import { homeActionLabel, type SurfaceEntry } from "@/lib/surfaceStack";
import { buildTonightChip } from "@/lib/mapChromeTiers";
import { planDoorWords, type PlanDoor } from "@/lib/planActivationPill";
import { tonightPubListingCount } from "@/lib/tonightOutListings";
import {
filtersForCuratedCrawl,
generatedMapDrinkLane, cityStatusAreaFor,
detailStatusFor,
mapSelectionNotice,
mapSelectionNoticeFromSearch,
retiredSelectionNameFor,
MAP_SELECTION_NOTICE_PARAM,
normaliseTonightVenueLookup,
activeLensLabelFor, drinkFiltersActiveFor,
drinkIndexStatusFor,
firstIdOf,
crawlJourneysWanted,
londonVenueSelection, isRecordlessMapSelection,
ukBaseRestoreFailureNotice, reviewedLondonOwnerFor, ukBaseSelectionSuccessor,
mapSelectionFrame,
mapPlaceContext,
mapShellClassName,
mapSurfaceIdFor,
mapSurfaceTitleFor, priceLegendInput, nightAreaSlugOf,
searchParamsQuery,
searchParamValue, suggestedRouteWanted,
tonightLaneKindFor,
tonightLaneReadState,
venueEntranceOvershootFor, type MapSelectionNotice,
type VenueDetailStatus,
builtStopCountFor,
routeDrinkLensCategory,
routeDrinkSelection
} from "@/lib/pubMap";
import { routeDrinkPricesForCategory } from "@/lib/mapPlanDrinkPresentation";
import {
parseUkPlaceIndex,
UK_PLACE_INDEX_PATH, type UkPlace
} from "@/lib/ukPlaceSearch";
import {
PLANNING_INTENT_CHANGED_EVENT
} from "@/lib/planningIntent";
import {
acceptMapVenue,
invalidateAcceptedArrivalSource,
readAcceptedArrivalSource,
scheduleAcceptedArrivalExpiry,
type AcceptedArrivalInput,
} from "@/lib/mapAcceptance";
import { VENUE_ACCEPTANCE_STORAGE_ERROR } from "@/lib/venueAcceptance";
import VenuePeekPlanDoor from "@/components/map/inspector/VenuePeekPlanDoor";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { crawlInProgress, linkedPlanPubId, phoneVenuePlanDoor } from "@/lib/venuePlanDoor";
import { PLAN_MANUAL_ENTRY_HREF } from "@/lib/mapArrivalParams";
import VenueActionSummary, { VenueActionFavoritePintPrice, VenueActionLensPrice } from "@/components/map/inspector/VenueActionSummary";
import VenueCheaperNearby from "@/components/map/VenueCheaperNearby";
import MapSearchPriceResults from "@/components/map/MapSearchPriceResults";
import { venueActionCardWalk } from "@/lib/venueActionCard";
const ActiveRoundChip = dynamic(() => import("@/components/map/ActiveRoundChip"), {
  ssr: false,
});
// Only ever mounted for a tapped UK base pin, so it stays off the map's
// critical chunk exactly like the curated inspector above it.
const UnverifiedPubSheet = dynamic(
  () => import("@/components/map/UnverifiedPubSheet"),
  { ssr: false },
);
// Only ever mounted for a tapped Shoreditch coffee pilot cafe.
const CoffeePilotSheet = dynamic(
  () => import("@/components/map/CoffeePilotSheet"),
  { ssr: false },
);
// Only ever mounted for a tapped London restaurant.
const LondonRestaurantSheet = dynamic(
  () => import("@/components/map/LondonRestaurantSheet"),
  { ssr: false },
);
// Only ever mounted for a linked London fast-food counter (the Lucia 🐐 lens).
const LondonFoodPlaceSheet = dynamic(
  () => import("@/components/map/LondonFoodPlaceSheet"),
  { ssr: false },
);
// Only ever mounted when the coffee lens could not read the pilot.
const CoffeePilotLoadFailed = dynamic(
  () => import("@/components/map/CoffeePilotLoadFailed"),
  { ssr: false },
);
const MapToolbar = dynamic(() => import("@/components/map/MapToolbar"), {
  ssr: false,
});
const DesktopMapDiscoveryControls = dynamic(() => import("@/components/desktop/DesktopMapDiscoveryControls"), { ssr: false });
// Desktop right-rail (D3.1): off the critical map chunk and never on mobile.
const MapDesktopRail = dynamic(() => import("@/components/map/MapDesktopRail"), {
  ssr: false,
});
// List view (a11y keyboard venue path) joins the off-critical-path dynamic set:
// it renders on demand, so it must not enter the eager map chunk (#306 budget).
const MapVenueList = dynamic(() => import("@/components/map/MapVenueListLoader"), {
  ssr: false,
});

const CitySuggestBanner = dynamic(
  () => import("@/components/map/CitySuggestBanner"),
  { ssr: false },
);
const CityStatusBanner = dynamic(
  () => import("@/components/map/CityStatusBanner"),
  { ssr: false },
);
const TonightLane = dynamic(() => import("@/components/map/TonightLane"), {
  ssr: false,
});
const MapConciergeAsk = dynamic(
  () => import("@/components/map/MapConciergeAsk"),
  { ssr: false },
);
const MapOnboardingOverlay = dynamic(
  () =>
    import("@/components/map/pubmap/MapOnboardingOverlay").then((m) => ({
      default: m.MapOnboardingOverlay,
    })),
  { ssr: false },
);
const ZonePicker = dynamic(() => import("@/components/map/ZonePicker"), { ssr: false });
const AreaSheet = dynamic(() => import("@/components/map/AreaSheet"), {
  ssr: false, loading: () => <AreaSheetWait>Loading nearby pubs…</AreaSheetWait>,
});
const ChooseAreaSheet = dynamic(() => import("@/components/map/ChooseAreaSheet"), {
  ssr: false, loading: () => <AreaSheetWait>Loading areas…</AreaSheetWait>,
});
const MapArrivalCard = dynamic(() => import("@/components/map/MapArrivalCard"), {
  ssr: false,
});

// The "Near me now" instant-answer cards (Cycle 3, Lane 1). Loaded lazily so it
// never rides in the eager map chunk (perf budget, PR #306) — it only mounts
// when the Near-me sheet opens, and answers from the already-loaded venues.
const MapNearMe = dynamic(() => import("@/components/nearme/MapNearMe"), { ssr: false });
// The saved-drink offer reads the account profile only when the Near me sheet opens.
const NearMeSavedDrink = dynamic(() => import("@/components/nearme/NearMeSavedDrink"), { ssr: false });

// A same-tab PlanningIntent write raises no `storage` event, so this lane also
// listens for the writer's own announcement. Without it the accepted-arrival
// answer only refreshed because the snapshot callback's identity changed with
// the search params, which is a coincidence rather than a subscription.
const ACCEPTED_ARRIVAL_EVENTS = [
  "storage",
  "popstate",
  PLANNING_INTENT_CHANGED_EVENT,
] as const;

function subscribeAcceptedArrival(
  query: () => AcceptedArrivalInput,
  onStoreChange: () => void,
): () => void {
  let cancelExpiry: () => void = () => {};
  let scheduleExpiry: () => void = () => {};
  const notify = () => {
    invalidateAcceptedArrivalSource();
    onStoreChange();
    scheduleExpiry();
  };
  scheduleExpiry = () => {
    cancelExpiry();
    cancelExpiry = scheduleAcceptedArrivalExpiry(query(), notify);
  };
  for (const name of ACCEPTED_ARRIVAL_EVENTS) window.addEventListener(name, notify);
  scheduleExpiry();
  return () => {
    cancelExpiry();
    for (const name of ACCEPTED_ARRIVAL_EVENTS) window.removeEventListener(name, notify);
  };
}

function noAcceptedArrivalSource(): null {
  return null;
}

// One frozen empty gazetteer, so a non-London city hands every reader of
// `localities` the same reference rather than a fresh array every render.
const NO_LOCALITIES: Locality[] = [];
/** A limited-coverage arrival searches no curated venues; UK places fill the gap. */
const NO_SEARCH_VENUES: Venue[] = [];

// From 769px the venue drawer is a side panel and the map chips take the lane
// beside it; from 641px to 768px it is a full-width sheet and the chips leave
// the layout (components/map/mapBannerStaging.css).
const DRAWER_SIDE_LANE_MEDIA_QUERY = "(min-width: 769px)";

function subscribeDrawerSideLaneViewport(onChange: () => void): () => void {
  const query = window.matchMedia(DRAWER_SIDE_LANE_MEDIA_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
function drawerSideLaneViewportSnapshot(): boolean {
  return typeof window !== "undefined" && window.matchMedia(DRAWER_SIDE_LANE_MEDIA_QUERY).matches;
}

// mergeVenueDrops (lib/venues.ts) folds drops into DERIVED SUMMARY SIGNALS only:
// a bare price is never a story, and demo seeds never move prices or hasStory.

// Older builds mirrored hand-built stop ids here. Nothing reads the key, and
// the URL is the only share and restore source. Clear removes a leftover copy.
const BUILT_STORAGE_KEY = "pubmax_built_ids";

// crawlStopsFromPubIds, filtersForCuratedCrawl, resolveSeededCuratedCrawl,
// MapSeed and buildMapSeed (all pure) now live in @/lib/pubMap.

// useLandmarkJourney and useLogIntent now live in
// components/map/pubmap/useLandmarkJourney.ts and .../useLogIntent.ts.

const TONIGHT_OVERLAY_DISMISSED_KEY = "pubmaxx.tonightOverlay.dismissed";

function readOnboardingDismissed(): boolean {
  if (typeof window === "undefined") return true; // SSR: never render the overlay server-side
  try {
    return window.sessionStorage.getItem(ONBOARDING_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function readTonightOverlayDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(TONIGHT_OVERLAY_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

// normaliseTonightVenueLookup (pure) now lives in @/lib/pubMap.

// G3: per-band session dismiss for the Place story deep-link chip. Distinct from
// ONBOARDING_DISMISSED_KEY so dismissing one never silences the other.
function readBandChipDismissed(bandId: string): boolean {
  if (!bandId || typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(bandChipDismissedKey(bandId)) === "1";
  } catch {
    return false;
  }
}

/**
 * The name the top bar is allowed to print.
 *
 * A remembered chosen area wins while the view is still over it, then the
 * arrival's own place name, then the claim the VIEW earned (areaClaimedByViewport answers null for a view over no
 * single area), and the city name is the fallback. It lives here because
 * __tests__/ukPlaceMapArrival.test.ts pins this chain to this file.
 */
function mapChipLabelFor(input: {
  mapChosenArea: { cityId: CityId; label: string } | null;
  /** Whether the remembered area still names what the view shows. */
  mapChosenAreaInView: boolean;
  cityId: CityId;
  ukPlaceArrival: { name: string } | null;
  claimedArea: { name: string } | null | undefined;
  mapContextName: string;
}): string {
  const { mapChosenArea, mapChosenAreaInView, cityId, ukPlaceArrival, claimedArea, mapContextName } = input;
  return mapChosenArea && mapChosenAreaInView && mapChosenArea.cityId === cityId
    ? mapChosenArea.label
    : ukPlaceArrival?.name ?? claimedArea?.name ?? mapContextName;
}

/**
 * Whether a remembered area still names what the view shows. Until the map has
 * settled somewhere new since the area was chosen, the choice has met no view
 * yet (the camera is still flying to it), so it keeps the chip.
 */
function useRememberedAreaInView(
  area: (Parameters<typeof rememberedAreaNamesView>[0] & { cityId: CityId; slug: string }) | null,
  bounds: MapBounds | null,
  viewCenter: [number, number],
  viewer: UserLocation | null,
): boolean {
  const key = area ? `${area.cityId}:${area.slug}` : "";
  const [seen, setSeen] = useState<{ key: string; bounds: MapBounds | null }>({ key: "", bounds: null });
  if (seen.key !== key) {
    setSeen({ key, bounds });
  }
  if (!area) return false;
  const metAView = seen.key === key && seen.bounds !== bounds;
  return !metAView || rememberedAreaNamesView(area, bounds, viewCenter, viewer);
}

/**
 * What's On is a lens on the night, one row down from the map: the chip that
 * used to sit beside the drink lane is gone so the phone map rests on one
 * Explore dock. It heads the phone Filters sheet and opens the same Tonight sheet.
 */
function MobileMapTonightLens({
  rowCount,
  nearReader,
  onOpen,
}: {
  rowCount: number;
  nearReader: boolean;
  onOpen: () => void;
}) {
  const tonightLens = buildTonightChip(rowCount, nearReader);
  if (!tonightLens) return null;
  return (
    <button
      type="button"
      className="mobileMapTonightLens"
      aria-label={tonightLens.ariaLabel}
      onClick={onOpen}
    >
      <CalendarClock size={16} aria-hidden="true" />
      <span className="mobileMapTonightLensText">
        <strong>{tonightLens.label}</strong>
        <small>{tonightLens.count}{nearReader ? " near you" : " in London"}</small>
      </span>
      <ChevronRight size={16} aria-hidden="true" className="mobileMapTonightLensChevron" />
    </button>
  );
}

export default function PubMap(entry: MapEntry) {
  return <MapApplication model={useLiveMap(entry)} />;
}

function MapApplication({ model }: { model: LiveMapModel }) {
  const { cityId } = model;
  const {
    city, ukPlaceArrival, ukNationalBrowse, cameraReset, arrivalSearch, arrival, namedAreaArrival,
    mapOpeningNeedsResolution, initialMapView, mobileViewport, railViewport, isLondon, mapDisplayName,
    searchParams, seed, restoredMobileSession, explicitArrivalIntent, cameraOwnership,
    invalidatePrivateCamera, openingLocationResolved, restoredSession, setUkBaseRestore, loaded,
    cityLandmarks, cityStoryBands, cityCuratedCrawls, loadedCityId, venueDataReady, venueIndexAttempt,
    venueIndexFailed, reloadVenueIndex, mapCanvasReady, liveMap, pinsRevealed, mapSoftRetryActive,
    mapCanvasErrored, slimPins, mapCameraTouched, mapCameraTouchedRef, claimMapCamera, detailById,
    setDetailById, selectedVenueId, setSelectedVenueId, selectedVenueRequestToken,
    setSelectedVenueRequestToken, setCloseVenueRequestToken, searchPickedVenueId, setSearchPickedVenueId,
  } = model.session;
  const { beginPlace, candidate, dismiss, offer } = model.session.historyCamera;
  const {
    storedFilters, setFilters, drinkMaxPence, setDrinkMaxPence, filters, setViewFilters: writeViewFilters, lastOrdersIds,
    lastOrdersReading, lastOrdersFailed, spoonsValueOn, setSpoonsValueOn, setSpoonsValueRead,
    spoonsValueLens, spoonsValueLane, experienceLens, setExperienceLens, mapViewport, areaFocus,
    setAreaFocus, awaitingFirstFocus, mapBounds, settledMapBoundsCityId, poiHidden, setPoiHidden,
    venueKindVisibility, setVenueKindVisibility, setNearbyMapResult, setNearbyRequestToken,
    nearbyLoadedPoint, setNearbyLoadedPoint, activeBandId, setActiveBandId, favoritePint, pinFavoritePint,
    setFavoritePintState, savedOnly, setSavedOnly, savedIds, setSavedIds, nearbyLoading, setNearbyLoading,
    userLocation, setUserLocation, readerPosition, showMapArrivalCard, showMapWelcome, logIntentFallbackVisible,
    setLogIntentFallbackVisible, clearLogIntent, restoreLogIntent, hasReactiveLogIntent,
    hasCategoryPriceIntent, setMapListOpen, mapListOpen, mapListSortMode, setMapListSortMode,
    visibleVenueState, renderedMapState, basemapProvider, baseVenues, pintDrops, dropSignals,
    refreshVenueDrops, closeComposer, setComposerOpen, communityPrices, loadNoAlcoholPriceIndex,
    loadDrinkCategoryIndex, mapDrinkLensCategory, activeMapDrinkLane, coffeePilotLensOn, coffeePilot,
    retryListedPrices, budgetReadStatus, drinkLensPrices, filterDrinkBudgetVenues, budgetLane,
    activeBudgetPence, clearBudget, drinkIndexStatus, namedBeer, coffeeRowsInView, listLensStatus, noAlcoholLensPrices, phoneListOrigin,
  } = model.filters;
  const {
    slimLoaderRef, slimLoaderGenerationRef, liveShardLoadStatusRef, completeCountSlugs,
    refreshCountCoverage, pubsLoadedWithin, mergeSlimVenues, mapCanvasUnavailable,
    secondaryStreamsHeld, viewShardsLanding, mapRecoverySlow, mapLoadingActive,
  } = model.viewport;
  const {
    venues, searchVenues, pubVenues, venueById, zoneIndex, venueSignals, effectiveMapFilters, openNowStateById,
    nearbyMapResultForView, nearMeFilters, nearMeCount, setNearMeListed, kindVisibleMapVenues, priceBanded, canvasVenues, experienceLensPrices,
    activeLensPrices, activeLensNoun, mapVenueListVenues, mapVenueListInput, explorePin, setExplorePin,
    baseKindFilter, hiddenOverview, renderedBasePubs, ukBaseStatus, mapListBaseStatus, priceAreasApply, residentUkBasePubs,
  } = model.pins;
  useEffect(warmIntentPanels, [cityId]);
  // National gazetteer for map search (same places.json as the /places town search).
  // Loaded once when the reader types two characters or arrives on a national
  // / uncovered surface — never on every keystroke.
  const [ukPlaces, setUkPlaces] = useState<readonly UkPlace[]>([]);
  const ukPlacesPromiseRef = useRef<Promise<readonly UkPlace[]> | null>(null);
  const loadUkPlaces = useCallback((): Promise<readonly UkPlace[]> => {
    if (ukPlacesPromiseRef.current) return ukPlacesPromiseRef.current;
    const pending = fetch(UK_PLACE_INDEX_PATH)
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const places = parseUkPlaceIndex(await response.json());
        setUkPlaces(places);
        return places;
      })
      .catch(() => {
        ukPlacesPromiseRef.current = null;
        return [] as readonly UkPlace[];
      });
    ukPlacesPromiseRef.current = pending;
    return pending;
  }, []);
  const locationAllowsOnboarding = useSyncExternalStore(
    subscribePromptBudget,
    locationAllowsInterruptivePrompt,
    () => false,
  );
  const drawerSideLaneViewport = useSyncExternalStore(
    subscribeDrawerSideLaneViewport,
    drawerSideLaneViewportSnapshot,
    () => false,
  );
  const mapSearchPlaceholder = arrival.searchPlaceholder;
  const sunChaserOn = useSunChaserEnabled();
  const mapChosenArea = useSyncExternalStore(
    subscribeMapChosenArea,
    readMapChosenArea,
    () => null,
  );
  const ambientBannerLane = !mobileViewport && !mapCameraTouched;
  const dismissAmbientBanners = useCallback(() => {
    // The reader's own first move on the map answers the first-visit ask. See
    // lib/mapFirstVisitArrival.ts; this fires on a GESTURE only, never on a
    // camera move the app made for them (PubMapCanvas emitUserCameraMove).
    dismissMapFirstVisitArrivalOnMapUse();
    cameraOwnership.invalidate();
    claimMapCamera();
  }, [cameraOwnership, claimMapCamera]);
  const [detailStatusById, setDetailStatusById] = useState<Map<string, VenueDetailStatus>>(
    () => new Map(),
  );
  const reactiveAcceptanceSearch = searchParamsQuery(searchParams);
  // Canonicalising an alias `sel` moves the URL with history.replaceState,
  // which useSearchParams never hears, so the live location is the only honest
  // reading of which Venue this arrival is about. The router's own params stay
  // in the dependency list because a client navigation is the other way this
  // answer changes, and they are the SSR-safe reading before a window exists.
  const acceptanceQuery = useCallback((): AcceptedArrivalInput => {
    const routerSearch = reactiveAcceptanceSearch ? `?${reactiveAcceptanceSearch}` : "";
    const search = typeof window === "undefined" ? routerSearch : window.location.search;
    return {
      search,
      selectedVenueId: new URLSearchParams(search).get("sel") ?? seed.selectedVenueId,
      cityId,
    };
  }, [cityId, reactiveAcceptanceSearch, seed.selectedVenueId]);
  const acceptedArrivalSnapshot = useCallback(
    () => readAcceptedArrivalSource(acceptanceQuery()),
    [acceptanceQuery],
  );
  const acceptedArrivalSubscription = useCallback(
    (onStoreChange: () => void) => subscribeAcceptedArrival(acceptanceQuery, onStoreChange),
    [acceptanceQuery],
  );
  const acceptedArrivalSource = useSyncExternalStore(
    acceptedArrivalSubscription,
    acceptedArrivalSnapshot,
    noAcceptedArrivalSource,
  );
  const [arrivalSelectionNotice, setArrivalSelectionNotice] = useState<MapSelectionNotice | null>(
    () => mapSelectionNoticeFromSearch(currentSearch()),
  );
  const [selectionNotice, setSelectionNotice] = useState<MapSelectionNotice | null>(
    () => arrivalSelectionNotice,
  );
  // The name a retired pub's selection notice prints, from its own detail read.
  const [retiredSelectionName, setRetiredSelectionName] = useState<string | null>(null);
  useEffect(() => {
    if (!selectionNotice || typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has(MAP_SELECTION_NOTICE_PARAM)) return;
    url.searchParams.delete(MAP_SELECTION_NOTICE_PARAM);
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  }, [selectionNotice]);
  const [acceptanceError, setAcceptanceError] = useState<string | null>(null);
  const preSheetFocusRef = useRef<HTMLElement | null>(null);
  const [venueInitialTab, setVenueInitialTab] = useState<VenueTabRequest>("overview");
  const [gettingHomeRequestId, setGettingHomeRequestId] = useState(0);
  const changeSpoonsValue = useCallback((next: boolean) => {
    setSpoonsValueOn(next);
    // The event that started the read is where the wait is said out loud.
    setSpoonsValueRead(spoonsValueReadForToggle(next));
  }, [setSpoonsValueOn, setSpoonsValueRead]);
  const [mapOverlay, setMapOverlay] = useState<MapOverlay>(() => {
    const restored = restoredMobileSession?.openSheet;
    return restored && !["venue", "planner"].includes(restored) ? restored : "none";
  });
  const [chooseAreaLocationNote, setChooseAreaLocationNote] = useState<string | null>(null);
  const [chooseAreaOpening, setChooseAreaOpening] = useState(false);
  const openChooseAreaRef = useRef<(locationNote?: string | null, openingFlow?: boolean) => void>(() => {});
  const [mobileLayersTab, setMobileLayersTab] = useState<"key" | "layers" | "prices" | "events" | "transit">("key");
  const tflStatus = useMobileTflStatus(cityId);
  const [pendingNearMeRequest, setPendingNearMeRequest] =
    useState<PendingNearMeRequest | null>(null);
  const {
    mode,
    setMode,
    releasePlannerMode,
    builtIds,
    setBuiltIds,
    routeMapped,
    setRouteMapped, mapRoute, hideRoute, routeRequestToken,
    planningOpen,
    setPlanningOpen,
    plannedNightArea, activateGeneratedPlan, unpricedPlan, selectMapDrink,
    walkRequest, altStyle, setAltStyle, closedStops, dismissClosedStops,
  } = useMapPlanCoordinator({
    mode: seed.mode,
    builtIds: seed.builtIds,
    routeMapped: seed.routeMapped,
    nightArea: restoredSession.nightArea,
    planningOpen: restoredSession.plannerOpen,
    crawlId: seed.crawlId, unpricedPlan: seed.unpricedPlan, altStyle: seed.altStyle, closedStops: seed.closedStops,
  }, reactiveAcceptanceSearch, adoptWalkDrink);
  // Live landmark selection for shareable ?landmark= URLs (seeded once, then
  // updated when the user opens/dismisses a landmark card on the map).
  const [activeLandmarkId, setActiveLandmarkId] = useState<string>(restoredSession.landmarkId);
  // Map-first layout: the planner (left drawer) is hidden until the user asks
  // for it. Curated crawl arrivals stay map-first (polyline + chip); other
  // shared/restored crawl links still open straight into planning.
  // Explicit route mapping: a suggested crawl can exist without drawing on the
  // clean first map. Once the user chooses "Map route" (or a curated/nearby
  // crawl), keep the line visible even if the mobile planner closes.
  // Lights ActiveRoundChip immediately after Plan-drawer Start Round (stay-on-map).
  const [activeRoundStartedCode, setActiveRoundStartedCode] = useState<string | null>(null);
  const [nearbyError, setNearbyError] = useState<string | null>(null);
  const nearMeNotice = useNearMeNotice({ error: nearbyError, planningOpen, onDismiss: () => setNearbyError(null) });
  // Purpose-limited copy used only after the viewer explicitly asks for travel
  // times. A location granted for "Pubs near me" must not silently become a
  // precise journey request for every venue they inspect.
  const [venueJourneyLocation, setVenueJourneyLocation] =
    useState<UserLocation | null>(null);
  const [locationRequestStatus, setLocationRequestStatus] =
    useState<LocationRequestStatus>("idle");
  // The curated crawl whose blurb is shown under the route title. Seeded from
  // ?crawl= / matching pubs= on curated arrival; cleared when the user mutates stops
  // or the mounted map adopts a walking-route link.
  const [activeCrawl, setActiveCrawl] = useActiveCuratedCrawl<CuratedCrawl>(seed.activeCrawl, walkRequest);
  const curatedWalk = activeCrawl?.walk;
  const applyCuratedCrawlHydration = useCallback((hydration: CuratedCrawlHydration) => {
    setMode("build");
    setBuiltIds(hydration.crawl.venueIds);
    setRouteMapped(true);
    setFilters(hydration.filters);
    setAltStyle(hydration.altStyle);
    setActiveCrawl(hydration.crawl);
  }, [setActiveCrawl, setAltStyle, setBuiltIds, setFilters, setMode, setRouteMapped]);
  const crawlHydrationPending = useCuratedCrawlHydration({
    arrivalSearch, cityId, seed, walkRequest,
    snapshot: { mode, builtIds, activeCrawl, filters, altStyle, routeMapped },
    onHydrate: applyCuratedCrawlHydration,
  });
  // §4.5 onboarding: has the viewer dismissed (or acted on) the "Start with a
  // story" overlay this session? Lazy init reads sessionStorage once, SSR-safe.
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(readOnboardingDismissed);
  // G3: per-band dismiss set for the Place story deep-link chip. Seeded from the
  // arrival band; grows when the viewer dismisses or switches to an already-
  // dismissed band this session.
  const [dismissedBandIds, setDismissedBandIds] = useState<Set<string>>(() => {
    if (!seed.bandId || !readBandChipDismissed(seed.bandId)) return new Set();
    return new Set([seed.bandId]);
  });
  const [tonightOverlayVisible, setTonightOverlayVisible] = useState(false);
  const [tonightDismissed, setTonightDismissed] = useState<boolean>(
    readTonightOverlayDismissed,
  );
  // W2: the live-events lane is map-first — a compact top chip until requested.
  const [tonightLaneOpen, setTonightLaneOpen] = useState(false);
  /** Once the viewer collapses a deep-linked lane, don't keep forcing it open. */
  const [dismissedTonightSrc, setDismissedTonightSrc] = useState<string | null>(null);
  const { opportunities: tonightOpportunities, status: tonightStatus } =
    useTonightOpportunities(isLondon);
  // W1: PRIMARY What's-On spine — venueId-joined pub events on tonight. Feeds
  // the pin badges (summary) and the Tonight lane (rows). Nearness uses the
  // same geolocation the walk labels and near-me shard merge already share.
  const whatsOnTonight = useWhatsOnTonight(isLondon, userLocation);

  // Mobile bottom-sheet drag (GH #17) — state + pointer handlers live in
  // useSheetDrag. Two instances: venue (right) and planner (left). A fling
  // past peek dismisses that sheet. "half" is the default resting snap;
  // open/pick handlers re-assert it below.
  //
  // A fling-dismiss is the gesture's Back: it leaves this sheet for whatever
  // opened it, exactly as the Back arrow does, because two different backs is
  // worse than one. The trail is assembled further down this component, so the
  // gesture reaches it through a ref.
  const compareDrinkRef = useRef<(drink: CompareDrink) => void>(() => {});
  const surfaceBackRef = useRef<() => void>(() => {});
  const surfaceCompleteRef = useRef<(id: MapOverlay) => void>(() => {});
  const surfaceLeaveRef = useRef<(id: MapSurfaceId, close: () => void) => void>((_id, close) => close());
  const surfaceOpenRef = useRef<(entry: SurfaceEntry<MapSurfaceState>) => void>(() => {});
  const surfaceStateRef = useRef<MapSurfaceState>(EMPTY_MAP_SURFACE_STATE);
  const {
    sheetSnap,
    setSheetSnap,
    sheetDragY,
    setSheetDragY,
    sheetReleaseVelocity,
    onSheetDragStart,
    onSheetDragMove,
    onSheetDragEnd,
  } = useSheetDrag(() => surfaceBackRef.current());

  const [venueRevealRequest, setVenueRevealRequest] =
    useState<VenueRevealRequest | null>(null);
  const [venueRevealEntranceActive, setVenueRevealEntranceActive] =
    useState(false);
  const [venueRevealSettleSequence, setVenueRevealSettleSequence] = useState(0);
  const revealSequenceRef = useRef(0);
  const lastRevealAtRef = useRef<number | null>(null);
  const interruptVenueReveal = useCallback(() => {
    setVenueRevealRequest((current) =>
      !current || current.interrupted ? current : { ...current, interrupted: true },
    );
  }, []);
  const beginReveal = useCallback(
    (
      venueId: string,
      rows: VenueRevealRequest["rows"],
      lane: VenueRevealRequest["lane"],
    ) => {
      const now = Date.now();
      const form = revealForm(now, lastRevealAtRef.current);
      lastRevealAtRef.current = now;
      revealSequenceRef.current += 1;
      setVenueRevealEntranceActive(form === "full");
      setVenueRevealRequest({
        sequence: revealSequenceRef.current,
        venueId,
        startedAt: now,
        form,
        rows,
        lane,
        interrupted: false,
      });
    },
    [],
  );
  useEffect(() => {
    const request = venueRevealRequest;
    if (!request || request.interrupted || request.form !== "full") return;
    const remaining = Math.max(
      0,
      VENUE_REVEAL_CINEMA_MS - (Date.now() - request.startedAt),
    );
    const timer = setTimeout(() => setVenueRevealEntranceActive(false), remaining);
    return () => clearTimeout(timer);
  }, [venueRevealRequest]);
  const venueEntranceOvershoot = venueEntranceOvershootFor({
    entranceActive: venueRevealEntranceActive,
    reveal: venueRevealRequest,
    selectedVenueId,
  });

  const onVenueSheetDragStart = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      interruptVenueReveal();
      onSheetDragStart(event);
    },
    [interruptVenueReveal, onSheetDragStart],
  );

  const onVenueSheetDragMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      interruptVenueReveal();
      onSheetDragMove(event);
    },
    [interruptVenueReveal, onSheetDragMove],
  );

  const onVenueSheetDragEnd = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      onSheetDragEnd(event);
    },
    [onSheetDragEnd],
  );

  // Ref so fling-dismiss can call the same closePlanning as chrome buttons
  // without a hook ↔ callback cycle (useSheetDrag needs onDismiss up front).
  const closePlanningRef = useRef<() => void>(() => setPlanningOpen(false));
  const {
    sheetSnap: plannerSheetSnap,
    setSheetSnap: setPlannerSheetSnap,
    sheetDragY: plannerSheetDragY,
    setSheetDragY: setPlannerSheetDragY,
    sheetReleaseVelocity: plannerSheetReleaseVelocity,
    onSheetDragStart: onPlannerSheetDragStart,
    onSheetDragMove: onPlannerSheetDragMove,
    onSheetDragEnd: onPlannerSheetDragEnd,
  } = useSheetDrag(() => surfaceBackRef.current());

  const retireMapSurfaces = useCallback((retire: readonly MapSurfaceRetirement[]) => {
    if (retire.includes("venue")) setSelectedVenueId("");
    if (retire.includes("planner")) { releasePlannerMode(Boolean(curatedWalk)); setPlanningOpen(false); }
    if (retire.includes("overlay")) setMapOverlay("none");
    if (retire.includes("planner-sheet")) {
      setPlannerSheetSnap("half");
      setPlannerSheetDragY(null);
    }
  }, [curatedWalk, releasePlannerMode, setPlannerSheetDragY, setPlannerSheetSnap, setPlanningOpen, setSelectedVenueId]);
  const closePlanning = useCallback(() => retireMapSurfaces(["planner", "planner-sheet", "overlay"]), [retireMapSurfaces]);
  useLayoutEffect(() => {
    closePlanningRef.current = closePlanning;
  }, [closePlanning]);
  const mapSurfaceRef = useRef<VisibleMapSurface>({ lane: "none", surface: { kind: "none" } });
  const claimMapSurface = useCallback((event: MapSurfaceEvent) =>
    retireMapSurfaces(mapSurfaceTransition(mapSurfaceRef.current, event).retire), [retireMapSurfaces]);

  const openPlanning = useCallback(() => {
    surfaceOpenRef.current({
      id: "planner",
      title: PLAN_HEADING,
      state: surfaceStateRef.current,
    });
    claimMapSurface({ type: "open-planner" });
    if (isMobileViewport()) {
      closeComposer();
      setSheetSnap("half");
      setSheetDragY(null);
    }
    setPlanningOpen(true);
    setPlannerSheetSnap("half");
    setPlannerSheetDragY(null);
  }, [
    claimMapSurface,
    closeComposer,
    setPlannerSheetDragY,
    setPlannerSheetSnap,
    setPlanningOpen,
    setSheetDragY,
    setSheetSnap,
  ]);

  // The planner's own exits go Back when it is the top entry, so its browser entry goes too.
  const exitPlanning = useCallback(() => surfaceLeaveRef.current("planner", closePlanning), [closePlanning]);
  const togglePlanning = useCallback(() => (planningOpen ? exitPlanning() : openPlanning()), [exitPlanning, openPlanning, planningOpen]);

  // Greater London locality gazetteer (public/data/london_localities.json) —
  // hundreds of neighbourhood names the basemap paints, so map search can fly to
  // any of them, not just the modelled areas. London-only; fail-soft to [] so a
  // missing file or a non-London city just falls back to areas + boroughs.
  const [londonLocalities, setLondonLocalities] = useState<Locality[]>([]);
  useEffect(() => {
    if (cityId !== "london") return;
    let cancelled = false;
    fetch("/data/london_localities.json")
      .then((response) => (response.ok ? response.json() : null))
      .then((raw) => {
        if (cancelled || !raw) return;
        setLondonLocalities(parseLocalityGazetteer(raw));
      })
      .catch(() => {
        // No gazetteer (or bad JSON) — modelled areas + boroughs still search.
      });
    return () => {
      cancelled = true;
    };
  }, [cityId]);
  // Gate at the point of use (mirrors priceUpdates): the fetch is London-only, so
  // a non-London city never sees stale gazetteer rows in its search.
  const localities = cityId === "london" ? londonLocalities : NO_LOCALITIES;
  const drinkCoverage = useMemo(() => ({
    ...mapDrinkCoverage(pubVenues, activeMapDrinkLane, drinkLensPrices, venueIndexFailed ? "degraded" : !loaded || loadedCityId !== cityId ? "loading" : drinkIndexStatus),
    ...(coffeePilotLensOn ? { coffeePilot: { count: coffeePilot.cafes.length, status: coffeePilot.status } } : {}),
  }), [pubVenues, activeMapDrinkLane, drinkLensPrices, drinkIndexStatus, venueIndexFailed, loaded, loadedCityId, cityId, coffeePilotLensOn, coffeePilot.cafes.length, coffeePilot.status]);
  const hasSavedPub = useMemo(
    () => hasSavedPubVenue(pubVenues, savedIds),
    [pubVenues, savedIds],
  );
  const settledBuiltStopIds = useBuiltRouteHydration({
    venueDataReady,
    builtIds,
    venueById,
    setDetailById,
  });
  // A search field under the reader's finger owns the screen. This tracks
  // whether it still holds the caret; lib/mapSearchCamera owns the rule.
  const [mapSearchFieldFocused, setMapSearchFieldFocused] = useState(false);
  useEffect(() => {
    const readFocus = () =>
      setMapSearchFieldFocused(isMapSearchField(document.activeElement));
    readFocus();
    // focusout lands with activeElement on <body>; the focusin that follows in
    // the same tick corrects it, and the effect's cleanup drops the timer the
    // intermediate state armed. So a tab between two fields never moves the map.
    document.addEventListener("focusin", readFocus);
    document.addEventListener("focusout", readFocus);
    return () => {
      document.removeEventListener("focusin", readFocus);
      document.removeEventListener("focusout", readFocus);
    };
  }, []);
  // Held across signal-only changes (createMemberStabilizer): a sheet's own
  // reads rebuild the signals, but almost never which pins pass.
  const [stablePipelineVenues] = useState(() => createMemberStabilizer<Venue>());
  const pipelineVenues = useMemo(
    () =>
      stablePipelineVenues(
        filterDrinkBudgetVenues(filterMapVenues(
          venues,
          effectiveMapFilters,
          (id) => Boolean(venueSignals.get(id)?.hasPintDrops),
          (id) => openNowStateById?.get(id) ?? "unknown",
          venueSignals,
        )),
      ),
    [effectiveMapFilters, venues, venueSignals, openNowStateById, stablePipelineVenues, filterDrinkBudgetVenues],
  );
  const filteredVenues = useMemo(() => {
    const saved = savedOnly ? pipelineVenues.filter((v) => savedIds.has(v.id)) : pipelineVenues;
    return lastOrdersIds ? saved.filter((v) => lastOrdersIds.has(v.id)) : saved;
  }, [pipelineVenues, savedOnly, savedIds, lastOrdersIds]);
  const filteredPubVenues = useMemo(
    () => filteredVenues.filter(isPubVenue),
    [filteredVenues],
  );
  const mapResultsSettled = useMemo(() => loaded && loadedCityId === cityId && !lastOrdersReading, [loaded, loadedCityId, cityId, lastOrdersReading]);
  const mapResultsFailed = useMemo(() => venueIndexFailed || lastOrdersFailed, [venueIndexFailed, lastOrdersFailed]);
  const { queryVenues, pintCapMatched, resultCount: queryResultCount } = useMapQueryResults({ canvasVenues, filteredVenues, maxPrice: effectiveMapFilters.maxPrice, venueSignals, settled: mapResultsSettled, failed: mapResultsFailed });
  const favoriteBeer = favoriteBeerForMapPrice(pinFavoritePint, {
    drinkLens: activeLensPrices !== null, spoonsValue: Boolean(spoonsValueLane),
  });
  const searchView = useMapSearchView({ cityId, query: filters.query, matches: filteredVenues, queryVenues, lensPrices: activeLensPrices, favoriteBeer, signals: venueSignals, zoneIndex, wholeCity: { ready: loaded && loadedCityId === cityId, held: venues, add: mergeSlimVenues } });
  const londonRestaurantRead = useLondonRestaurants({
    selectedVenueId,
    selectedIsCafe: coffeePilot.byId.has(selectedVenueId),
    isLondon,
    restaurantKindVisible: venueKindVisibility.osmRestaurants,
    experienceLens,
    lensOwnsMap: activeLensPrices !== null,
    held: secondaryStreamsHeld,
    zoom: mapViewport.zoom,
  });
  const londonRestaurantsShown = londonRestaurantRead.mode;
  const londonPlacePick = londonVenueSelection({
    selectedVenueId,
    coffee: {
      lensOn: coffeePilotLensOn,
      status: coffeePilot.status,
      byId: coffeePilot.byId,
    },
    restaurants: {
      shown: londonRestaurantsShown !== "off",
      status: londonRestaurantRead.status,
      byId: londonRestaurantRead.byId,
    },
  });
  const selectedCoffeeCafe = londonPlacePick.cafe;
  const selectedLondonRestaurant = londonPlacePick.restaurant;
  // A London fast-food counter has no pin: it opens only from a link (the
  // soft drinks page's "Add a price"), so its small pack is read only for a
  // `venue-osm-` selection, and on every London map whatever lens is on.
  const londonFoodPick = useLondonFoodSelection({
    isLondon,
    selectedVenueId,
    otherSourcesRelease: londonPlacePick.release,
  });
  const selectedLondonFoodPlace = londonFoodPick.place;
  // The map's filters narrow the layer as they narrow curated pins, and a
  // drawn curated venue owns its own place, so the OSM row beside it is not drawn.
  const filteredLondonRestaurants = useFilteredLondonRestaurants({
    restaurants: londonRestaurantRead.restaurants,
    mode: londonRestaurantsShown,
    baseVenues,
    canvasVenues,
    filters: effectiveMapFilters,
    savedOnly,
    nearMe: nearbyMapResultForView,
    selectedVenueId,
  });
  const drawnLondonRestaurants = useStableRestaurantList(filteredLondonRestaurants);
  const activeLensLabel = activeLensLabelFor(mapDrinkLensCategory, experienceLens, filters.drinkSubtype);
  const activeDrinkPick = mapDrinkPickOption(activeMapDrinkPick(filters));
  const activeBand = useMemo(
    () => cityStoryBands.find((band) => band.id === activeBandId),
    [cityStoryBands, activeBandId],
  );
  const activePriceLegend = useMemo(
    () =>
      mapPriceLegend(
        priceLegendInput({
          experienceLens,
          activeLensLabel,
          activeLensNoun,
          drinkIndexStatus,
          renderedMapState,
          spoonsValueLane,
        }),
        ...priceBandAreasInView(mapViewport.center, mapBounds),
      ),
    [
      activeLensLabel, activeLensNoun,
      mapViewport.center, mapBounds,
      drinkIndexStatus,
      experienceLens,
      renderedMapState,
      spoonsValueLane,
    ],
  );
  const experienceSummary = useMemo(() => {
    if (experienceLens === "all") return "";
    let noAlcoholPriceCount = 0;
    let sourcedFoodPriceCount = 0;
    for (const price of experienceLensPrices?.values() ?? []) {
      if (price.source === "community") noAlcoholPriceCount += 1;
      if (price.source === "sourced-anchor") sourcedFoodPriceCount += 1;
    }
    return experienceLensSummary(
      experienceLens,
      noAlcoholPriceCount,
      sourcedFoodPriceCount,
      communityPrices.noAlcoholIndexStatus,
    );
  }, [
    communityPrices.noAlcoholIndexStatus,
    experienceLens,
    experienceLensPrices,
  ]);
  const openFairPint = useContext(OpenFairPint);
  const ukBasePubListModel = useMemo(
    () => {
      if (visibleVenueState?.cityId !== cityId) {
        return buildUkBasePubListModel([], phoneListOrigin);
      }
      const visibleIds = new Set(visibleVenueState.ukBasePubIds);
      return buildUkBasePubListModel(
        renderedBasePubs.filter((pub) => visibleIds.has(pub.id) && !baseKindFilter?.hides(pub)),
        phoneListOrigin,
      );
    },
    [baseKindFilter, cityId, phoneListOrigin, renderedBasePubs, visibleVenueState],
  );
  // The list makes visible restaurant pins reachable without the canvas.
  const londonRestaurantListModel = useMemo(() => {
    if (visibleVenueState?.cityId !== cityId) {
      return buildLondonRestaurantListModel([], phoneListOrigin);
    }
    const visibleIds = new Set(visibleVenueState.londonRestaurantIds);
    return buildLondonRestaurantListModel(
      drawnLondonRestaurants.filter((restaurant) => visibleIds.has(restaurant.id)),
      phoneListOrigin,
    );
  }, [cityId, drawnLondonRestaurants, phoneListOrigin, visibleVenueState]);
  // The place the map is OVER, and whether it is off the curated city.
  // Base-led chrome: uncovered place, national browse, or pan past cityMaxBounds.
  const { mapContextName, outsideCuratedBounds, baseLedChrome } = mapPlaceContext({
    placeArrivalName: arrival.placeName,
    nationalBrowse: ukNationalBrowse,
    center: mapViewport.center,
    city,
    // mapBounds is null until the canvas publishes its first moveend, which is
    // the same "a map that has not settled claims no place" rule the area lane
    // reads. Without it the opening centre answered the question before the
    // camera had drawn anything.
    viewportSettled: mapBounds !== null,
  });
  // The ambient lane describes the MAP. With the map's own venue view in the
  // canvas's place, a road-closure or another-city banner is a claim about
  // something the reader cannot see, and at 1440 it landed straight over the
  // card's sentence and first pub row.
  // ONE BANNER AT A TIME, and while the first-visit strip is up the strip IS
  // it (captain, 7 Sep 2026, over walk finding B9: eighteen controls, a closure
  // banner and the card at 1440 before a pin was tapped). The closure banner
  // is not lost, only deferred: it arrives the moment the ask is answered, and
  // on this surface the reader's own first move answers it.
  const ambientBannerLaneOpen =
    ambientBannerLane && !baseLedChrome
    && !showMapArrivalCard && !(curatedWalk && planningOpen)
    && mapAmbientBannersVisible({ canvasUnavailable: mapCanvasUnavailable });

  const shouldBuildSuggestedRoute = suggestedRouteWanted({
    hasFixedWalk: Boolean(curatedWalk), hasReactiveLogIntent: hasReactiveLogIntent || hasCategoryPriceIntent,
    planningOpen,
    routeMapped,
  });
  const areaPending = viewShardsLanding && !mapCanvasUnavailable && !venueIndexFailed;
  const suggestedRoute = useSuggestedRoute(
    shouldBuildSuggestedRoute, filteredPubVenues, filters, noAlcoholLensPrices, areaFocus,
    awaitingFirstFocus && namedAreaArrival?.cityId === cityId ? namedAreaArrival.slug : plannedNightArea, areaPending,
  );
  // C2 — a plan that's "on tonight" (lib/activePlan) draws on the map through
  // the SAME route paint the crawl planner uses. useActivePlanRoute carries the
  // live plan's stops; planStopsToRouteVenues resolves them (ordered, deduped,
  // real pins only) against the live venue index. Honest-empty: no active plan,
  // or none of its stops on the map, → [] → no overlay.
  const activePlanStops = useActivePlanRoute();
  const activePlanRoute = useMemo(
    () => planStopsToRouteVenues(activePlanStops, venueById),
    [activePlanStops, venueById],
  );
  // Pals walk together: the crew's opted-in Pals walk only the plan's own
  // route, never a crawl the reader is building beside it.
  const crewPals = useCrewPals();
  const { route, routePending, routeIncomplete, routeMappedActive, routeForMap, routeForMapLegs, walkForMap, mapRouting, walkingLegs, walkRouteNote } = useMapPlanPresentation({
    mode,
    builtIds,
    routeMapped,
    suggestedRoute,
    activePlanRoute,
    venueById,
    settledBuiltStopIds, activeCrawl,
  });
  // Tonight's plan is the route on the map, not a crawl the reader is building,
  // and the Pal waits at its next stop.
  const { routeIsActivePlan, activePlanHref, palNextStop } = useActivePlanPalNextStop(activePlanStops, activePlanRoute, routeMappedActive, venueById);
  // A suggested route exists behind the clean map, but its TfL legs are only
  // useful once the planner is open or the viewer explicitly maps it.
  const {
    byToIndex: journeyByToIndex,
    loading: journeyLoading,
    totalMinutes: journeyTotalMinutes,
  } = useCrawlJourneys(
    route,
    !routeIncomplete && crawlJourneysWanted(isLondon, planningOpen, routeMappedActive),
  );
  const distanceFromUserKm = useMemo(() => {
    const firstStop = route[0];
    if (!firstStop || !userLocation) return null;
    return haversineKm(
      [userLocation.lng, userLocation.lat],
      [firstStop.longitude, firstStop.latitude],
    );
  }, [route, userLocation]);

  const selectedVenue = useMemo(
    () => (selectedVenueId ? venueById.get(selectedVenueId) : route[0]),
    [route, selectedVenueId, venueById],
  );
  // The tapped UK base pub, held whole because it exists in no index this
  // component has: the map hands the record up with the tap. Selection itself
  // still runs through selectedVenueId, so Back/close and the selection ring
  // behave as they do for a curated pin. ?sel= deep-linking needs one extra
  // step the curated path doesn't: the id alone carries no record, so restore
  // rides the `at=` location hint (ukBaseRestore above) — the canvas flies
  // there, streams the one cell, and hands the resolved pub back through this
  // same click handler. A link without the hint gets the ring only, no sheet.
  const [selectedBasePub, setSelectedBasePub] = useState<UkBasePub | null>(null);
  // What is selected, and what that means for the sheet. A curated pin and a
  // tapped base pub fill the SAME drawer, so these five answers stay one read.
  const selectedDetailStatus = detailStatusFor(selectedVenueId, detailById, detailStatusById);
  const mapSelection = useMemo(
    () =>
      mapSelectionFrame({
        selectedVenueId,
        selectedVenue,
        selectedBasePub,
        selectedCoffeeCafe,
        selectedLondonRestaurant,
        selectedLondonFoodPlace,
        venueById,
        isPubVenue,
        lookupFailed: selectedDetailStatus === "unavailable",
      }),
    [
      selectedBasePub,
      selectedCoffeeCafe,
      selectedDetailStatus,
      selectedLondonFoodPlace,
      selectedLondonRestaurant,
      selectedVenue,
      selectedVenueId,
      venueById,
    ],
  );
  const selectedVenueResolvable = mapSelection.resolvable;
  const selectedVenueIsPub = mapSelection.isPub;
  const selectedVenueLabels = venueSheetLabels(selectedVenue);
  const selectedRetiredName = retiredSelectionNameFor(selectedVenueId, detailById);

  const venueIdByNormalisedName = useMemo(() => {
    const map = new Map<string, string>();
    for (const venue of venues) {
      const key = normaliseTonightVenueLookup(venue.name);
      if (key && !map.has(key)) map.set(key, venue.id);
    }
    return map;
  }, [venues]);

  // Keep the URL in sync so "Copy link" shares the current crawl. A restored
  // session is held back from the address bar until the reader changes
  // something: they typed a clean /map, and that address wins over stored
  // state. Restoring the map itself is untouched.
  const syncLandedCrawlContext = useCrawlUrlSync(
    useMemo(
      () => ({
        mode,
        filters: storedFilters,
        builtIds, unpricedPlan,
        selectedVenueId,
        bandId: activeBandId,
        altStyle,
        landmarkId: activeLandmarkId,
        crawlId: activeCrawl?.id ?? "",
        drinkMaxPence,
      }),
      [
        mode,
        storedFilters,
        builtIds, unpricedPlan,
        selectedVenueId,
        activeBandId,
        altStyle,
        activeLandmarkId,
        activeCrawl?.id,
        drinkMaxPence,
      ],
    ),
    restoredMobileSession !== null,
    crawlHydrationPending,
  );

  // Load the venue's community Pint Drops whenever the inspected venue changes.
  const selectedId = mapSelection.selectedId;
  const dropVenueId = selectedId ?? (mapSelection.basePubOpen ? selectedVenueId : "");
  useEffect(() => {
    if (!dropVenueId) return;
    return refreshVenueDrops(dropVenueId);
  }, [dropVenueId, refreshVenueDrops]);

  const currentVenueRevealRequest = useVenueRevealPriceView(
    venueRevealRequest, selectedId, communityPrices.byVenueId,
    experienceLens, mapDrinkLensCategory,
  );

  useEffect(() => {
    if (tonightStatus !== "ready" || tonightDismissed) return;
    Promise.resolve().then(() => setTonightOverlayVisible(true));
  }, [tonightStatus, tonightDismissed]);

  const selectVenue = useCallback(
    (
      id: string,
      initialTab: VenueTabRequest = "overview",
      requestToken = nextCameraRequestToken(),
      fromCoffee = false,
    ) => {
      if (!id) return;
      claimMapCamera();
      setNearbyMapResult(null);
      setArrivalSelectionNotice(null);
      setSelectionNotice(null);
      setAcceptanceError(null);
      setDetailStatusById((current) => {
        if (!current.has(id)) return current;
        const next = new Map(current);
        next.delete(id);
        return next;
      });
      surfaceOpenRef.current({
        id: "venue",
        title: "Pub detail",
        state: {
          ...surfaceStateRef.current,
          venueId: id,
          venueTab: initialTab,
          ...(fromCoffee ? { pairedPint: true } : {}),
        },
      });
      if (typeof document !== "undefined") {
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          active !== document.body &&
          active !== document.documentElement &&
          !active.closest(".mapDrawer, .mobileSheetPortal")
        ) {
          // Capture synchronously. Search closes and blurs its combobox in the
          // same event before React opens the drawer.
          preSheetFocusRef.current = active;
        }
      }
      setTonightLaneOpen(false);
      claimMapSurface({ type: "open-venue" });
      setVenueInitialTab(initialTab);
      if (initialTab === "getting-home") setGettingHomeRequestId((current) => current + 1);
      setSelectedVenueRequestToken(requestToken);
      setSelectedVenueId(id);
      closeComposer();
      const reducedMotion = venueRevealPrefersReducedMotion();
      if (mobileViewport && selectedVenueId && !reducedMotion) {
        interruptVenueReveal();
        setVenueRevealSettleSequence((current) => current + 1);
      }
      setSheetSnap(isUkBaseId(id) ? "peek" : "half"); // base pubs keep the map live for pin-to-pin switches
      setSheetDragY(null);
      if (reducedMotion) {
        setVenueRevealRequest(null);
      } else if (!isRecordlessMapSelection(id)) {
        const priceView = venueDrinkPriceView(
          communityPrices.byVenueId.get(id),
          experienceLens,
          mapDrinkLensCategory,
        );
        beginReveal(id, priceView.rows, priceView.lane);
      } else {
        setVenueRevealRequest(null);
      }
    },
    [
      setNearbyMapResult, setSelectedVenueRequestToken,
      beginReveal,
      claimMapCamera,
      claimMapSurface,
      closeComposer,
      communityPrices.byVenueId,
      experienceLens,
      interruptVenueReveal,
      mapDrinkLensCategory,
      mobileViewport,
      setSelectedVenueId,
      setSheetSnap,
      setSheetDragY,
      selectedVenueId,
      setVenueRevealSettleSequence,
    ],
  );
  useEarlyVenueSelection(selectVenue, dismissAmbientBanners);
  const acceptStop1 = useCallback((acceptedVenueId = selectedVenue?.id, targetCity = cityId) => {
    if (!acceptedVenueId) return false;
    const result = acceptMapVenue({
      cityId: targetCity, acceptedVenueId,
      drinkCategory: activeMapDrinkLane,
      search: currentSearch(),
    });
    if (!result.accepted || !result.telemetry || !result.destination) {
      setAcceptanceError(VENUE_ACCEPTANCE_STORAGE_ERROR);
      return false;
    }
    setAcceptanceError(null);
    trackEvent("venue_accepted", result.telemetry);
    trackEvent("planning_handoff_opened", { from: result.telemetry.source, to: "plan" });
    if (typeof window !== "undefined") window.location.assign(result.telemetry.source === "map-search" ? PLAN_MANUAL_ENTRY_HREF : result.destination);
    return true;
  }, [selectedVenue, cityId, activeMapDrinkLane]);

  const buildingCrawl = crawlInProgress({ mode, builtCount: builtIds.length });
  const linkedPlan = (id?: string) => id && !buildingCrawl ? () => acceptStop1(id, cityIdFromVenueId(id) ?? "london") : undefined;
  const handleUkBasePubClick = useCallback(
    (pub: UkBasePub, pinPrice?: string | null) => {
      const open = () => {
        setSelectedBasePub(pub);
        selectVenue(pub.id);
      };
      if (mobileViewport && pinPrice !== undefined && mapSurfaceRef.current.surface.kind === "none") setExplorePin({ baseId: pub.id, linkedId: linkedPlanPubId(pub), name: pub.name, latitude: pub.lat, longitude: pub.lng, area: pub.address || undefined, price: pinPrice ?? undefined, open });
      else open();
    },
    [setExplorePin, mobileViewport, selectVenue],
  );
  // Selecting anything else (or closing the sheet) retires the base pub, by
  // derivation rather than by a state-sync effect: the record only ever shows
  // while it IS the selection.
  const basePubOpen = mapSelection.basePubOpen;
  const coffeeCafeOpen = mapSelection.coffeeCafeOpen;
  const londonRestaurantOpen = mapSelection.londonRestaurantOpen;
  const londonFoodPlaceOpen = mapSelection.londonFoodPlaceOpen;
  // The sel entry's `at=` companion: a base pub's coordinates ride in the URL
  // because the id alone could not say which shard cell a shared/reloaded
  // link should stream. Empty for curated selections, which clears the param.
  const selectionHint =
    basePubOpen && selectedBasePub
      ? formatSelectionHint(selectedBasePub.lat, selectedBasePub.lng)
      : "";

  const prefetchVenueDetail = useCallback((id: string) => {
    if (isRecordlessMapSelection(id)) return;
    warmVenueOnIntent(id);
  }, []);

  // ?sel= client-nav sync — verbatim in components/map/pubmap/useSelParamSync.ts.
  const selParam = searchParamValue(searchParams, "sel");
  // A walking-route link that names no pub lets go of the one left open before
  // it, and the entry the link landed becomes the map's root.
  const [landedWalkEntry, setLandedWalkEntry] = useState(0);
  const retireSelectionForWalk = useCallback(() => {
    setSelectedVenueId("");
    setLandedWalkEntry((count) => count + 1);
  }, [setSelectedVenueId]);
  useSelParamSync({
    selParam,
    selectedVenueId,
    selectVenue,
    walkRequest,
    clearSelection: retireSelectionForWalk,
  });

  // W3 cheap-round / vertical deep links: /map?src=whats-on-deal opens the
  // Tonight lane already filtered to that kind (exact allowlisted tokens only).
  const srcParam = searchParamValue(searchParams, "src");
  const tonightDeepLinkKind = useMemo((): WhatsOnKind | null => {
    const kindBySrc: Record<string, WhatsOnKind> = {
      "whats-on-quiz": "quiz",
      "whats-on-sport": "sport",
      "whats-on-deal": "deal",
      "whats-on-music": "music",
    };
    if (!isLondon) return null;
    return kindBySrc[srcParam] ?? null;
  }, [srcParam, isLondon]);
  const tonightLaneKind = tonightLaneKindFor(
    tonightDeepLinkKind,
    srcParam,
    dismissedTonightSrc,
  );
  const tonightLaneForcedOpen = Boolean(tonightLaneKind);

  // The landmark whose story is open, resolved against the city's own catalog.
  // Resolved HERE, ahead of the overlay coordination below, because the story
  // is a surface the reader is on: it hides the planning pill and it enters
  // the Back trail like the venue sheet and the planner do.
  const activeLandmark = useMemo(
    () =>
      activeLandmarkId
        ? cityLandmarks.find((landmark) => landmark.id === activeLandmarkId) ?? null
        : null,
    [activeLandmarkId, cityLandmarks],
  );
  const storyOpen = activeLandmark !== null;
  const mapSurface = mapSurfaceStateOf({
    splitList: splitListShown(railViewport, mapCanvasErrored, mapCanvasUnavailable),
    logIntentFallbackVisible,
    detailOpen: mapSelection.detailOpen,
    planningOpen,
    storyOpen,
    mapOverlay,
  });
  useLayoutEffect(() => {
    mapSurfaceRef.current = mapSurface;
  });
  const coordinatedMobileOverlay = mapSurfaceOverlay(mapSurface);
  const { active: logPickerActive, pricePicker: pricePickerOpen } = logPickerStateOf(
    mobileViewport,
    coordinatedMobileOverlay,
    logIntentFallbackVisible,
    hasCategoryPriceIntent,
  );
  const { location: logPickerLocation, locating: logPickerLocating, setLocation: setLogPickerLocation } = useLogPickerLocation(
    logPickerActive,
    userLocation,
  );
  // A fix granted for the log picker is still the reader's location: it ends
  // camera persistence for this mount exactly as every other location ask does.
  const receiveLogPickerLocation = useCallback((location: { lat: number; lng: number }) => {
    invalidatePrivateCamera();
    setLogPickerLocation(location);
  }, [invalidatePrivateCamera, setLogPickerLocation]);

  const logNearbyOrigin = useMemo(
    () => resolveLogNearbyOrigin({ pickerLocation: logPickerLocation, userLocation, mapCenter: mapViewport.center }),
    [mapViewport.center, userLocation, logPickerLocation],
  );
  const logNearbyCandidates = useMemo(
    () =>
      !logNearbyDataReady(logNearbyOrigin, cityId, nearbyLoadedPoint) ? [] : buildLogNearbyCandidates(
        pubVenues,
        undefined,
        logNearbyOrigin?.origin ?? null,
        LOG_NEARBY_MAX_KM,
        mapDrinkLensCategory,
        drinkLensPrices,
      ),
    [pubVenues, logNearbyOrigin, mapDrinkLensCategory, drinkLensPrices, nearbyLoadedPoint, cityId],
  );

  const showLoadedRoute = useCallback(
    (firstStopId: string, requestToken?: number) => {
      openPlanning();
      if (isMobileViewport()) {
        setVenueInitialTab("pints");
        return;
      }
      selectVenue(firstStopId, "overview", requestToken);
    },
    [openPlanning, selectVenue],
  );

  const { replaceRoute, leaveMap, loadPlan, replaceRouteQuestion } = useReplaceRouteQuestion({ builtIds, activeCrawl, syncUrl: syncLandedCrawlContext });
  useEffect(() => {
    const request = pendingNearMeRequest;
    if (request && !request.isCurrent()) return;
    const location = request?.location ?? logPickerLocation ?? userLocation ?? venueJourneyLocation;
    if (!location) return;
    const loader = slimLoaderRef.current;
    const finish = () => {
      if (
        !request ||
        !request.isCurrent() ||
        slimLoaderRef.current !== loader ||
        slimLoaderGenerationRef.current !== loaderGeneration
      ) return;
      if (request.kind === "map") {
        setNearbyMapResult(nearMeMapResult(location, filteredVenues));
        request.finish();
        if (request.mode === "tap" || request.mode === "arrival") setMapOverlay("near-me");
        return;
      }
      const ids = crawlVenueIdsNear(
        location.lat,
        location.lng,
        filteredPubVenues,
        request.stopCount,
      );
      request.finish();
      const [first] = ids;
      if (first === undefined) {
        setNearbyError(noCrawlNearCopy(location.lat, location.lng, pubVenues));
        return;
      }
      replaceRoute("Pubs near me", ids, () => {
        setMode("build");
        setBuiltIds(ids);
        mapRoute(request.requestToken);
        setActiveCrawl(null);
        showLoadedRoute(first, request.requestToken);
      });
    };
    if (!loader) {
      return;
    }
    const loaderGeneration = slimLoaderGenerationRef.current;
    const radiusKm = logPickerActive ? LOG_NEARBY_MAX_KM : WALKABLE_RADIUS_KM;
    let cancelled = false;
    if (
      nearbyLoadedPoint?.loader === loader &&
      nearbyLoadedPoint.generation === loaderGeneration &&
      nearbyLoadedPoint.lat === location.lat &&
      nearbyLoadedPoint.lng === location.lng && nearbyLoadedPoint.radiusKm >= radiusKm
    ) {
      void Promise.resolve().then(() => {
        if (!cancelled) finish();
      });
      return () => { cancelled = true; };
    }
    const failNearbyLoad = () => {
      if (
        cancelled ||
        !request ||
        !request.isCurrent() ||
        slimLoaderRef.current !== loader ||
        slimLoaderGenerationRef.current !== loaderGeneration
      ) return;
      setNearbyError("Nearby venues are unavailable right now.");
      request.finish();
    };
    void loader.nearPoint(location.lat, location.lng, radiusKm)
      .then((result) => {
        if (
          cancelled ||
          (request && !request.isCurrent()) ||
          slimLoaderRef.current !== loader ||
          slimLoaderGenerationRef.current !== loaderGeneration
        ) return;
        mergeSlimVenues(result.rows);
        refreshCountCoverage();
        if (result.status === "unavailable") {
          failNearbyLoad();
          return;
        }
        setNearbyLoadedPoint({ loader, generation: loaderGeneration, lat: location.lat, lng: location.lng, radiusKm, city: cityId });
      })
      .catch(() => {
        failNearbyLoad();
      });
    return () => {
      cancelled = true;
    };
  }, [
       setNearbyLoadedPoint, setNearbyMapResult, slimLoaderGenerationRef, slimLoaderRef, pubVenues,
    cityId,
    filteredPubVenues,
    filteredVenues,
    loaded,
    mergeSlimVenues,
    nearbyLoadedPoint,
    openingLocationResolved,
    pendingNearMeRequest,
    refreshCountCoverage,
    setActiveCrawl, setBuiltIds, setMode,
    mapRoute, showLoadedRoute, replaceRoute,
    logPickerLocation,
    logPickerActive,
    userLocation,
    venueJourneyLocation,
    venueIndexAttempt,
  ]);

  // Persist the favorite-pint choice as the user picks it (null = clear).
  const changeFavoritePint = useCallback((beerId: string | null) => {
    setFavoritePintState(beerId);
    if (beerId) {
      persistFavoritePint(beerId);
      notifyCheapPintPingQualified();
    } else clearFavoritePint();
  }, [setFavoritePintState]);

  // All drink-lane entry points share one write, and a lane switch clears its cap.
  const changeDrinkLane = useCallback(
    (lane: MapDrinkPick) => {
      selectMapDrink(mapDrinkPickLane(lane));
      setFilters((current) => applyMapDrinkPick({ ...current, query: withoutSearchDrinkWords(current.query) }, lane));
      if (lane !== DEFAULT_DRINK_LANE) changeFavoritePint(null);
    },
    [changeFavoritePint, setFilters, selectMapDrink],
  );

  const changeDrinkBrand = useCallback((brand: string, options?: Parameters<typeof filtersForPintBrand>[2]) => {
    selectMapDrink();
    setFilters((current) => filtersForPintBrand(current, brand, options));
  }, [setFilters, selectMapDrink]);

  const setViewFilters = useCallback((next: typeof filters) => {
    if (drinkSelectionChanged(filters, next)) selectMapDrink(next.drinkCategory);
    writeViewFilters(next);
  }, [filters, selectMapDrink, writeViewFilters]);

  const [personaLensId, setPersonaLensId] = useState<string | null>(null);
  // What the drinker had set before an experience view took the map. The view
  // has to stand the pint refinements down (they are invisible while it owns
  // the map, so they must also be inert), but standing something down is not
  // the same as throwing it away: coming back to All puts every one of them
  // back, exactly as filtersForExperienceLens already does for zone and the
  // price cap. Captured once, on the way OUT of All, so All → food → All is the
  // same round trip as All → no-alcohol → All.
  type ExperienceLensRestore = Pick<typeof filters, "drinkCategory" | "drinkBrand" | "drinkSubtype" | "topShelfOnly" | "requireCocktails"> & {
    favoritePint: string | null;
    personaLensId: string | null;
    venueKindVisibility: VenueKindVisibility;
  };
  const experienceLensRestoreRef = useRef<ExperienceLensRestore | null>(null);
  const [experienceLensHeldDrink, setExperienceLensHeldDrink] =
    useState<ExperienceLensRestore | null>(null);
  const routeDrink = routeDrinkSelection(experienceLens, filters, experienceLensHeldDrink, unpricedPlan);
  const routeLensCategory = routeDrinkLensCategory(routeDrink);
  useEffect(() => {
    if (routeLensCategory) loadDrinkCategoryIndex(routeLensCategory);
  }, [loadDrinkCategoryIndex, routeLensCategory]);
  const routeDrinkPrices = useMemo(
    () => routeDrinkPricesForCategory(routeLensCategory, mapDrinkLensCategory, drinkLensPrices, communityPrices.byVenueId),
    [communityPrices.byVenueId, drinkLensPrices, mapDrinkLensCategory, routeLensCategory],
  );
  const routeDrinkPriceStatus = drinkIndexStatusFor(
    routeLensCategory,
    "all",
    communityPrices.drinkCategoryIndexStatus,
    communityPrices.noAlcoholIndexStatus,
  );
  const experienceLensLiveRef = useRef<ExperienceLensRestore>({
    drinkCategory: filters.drinkCategory,
    drinkBrand: filters.drinkBrand,
    drinkSubtype: filters.drinkSubtype,
    topShelfOnly: filters.topShelfOnly,
    requireCocktails: filters.requireCocktails,
    favoritePint,
    personaLensId,
    venueKindVisibility,
  });
  useEffect(() => {
    experienceLensLiveRef.current = {
      drinkCategory: filters.drinkCategory,
      drinkBrand: filters.drinkBrand,
      drinkSubtype: filters.drinkSubtype,
      topShelfOnly: filters.topShelfOnly,
      requireCocktails: filters.requireCocktails,
      favoritePint,
      personaLensId,
      venueKindVisibility,
    };
  }, [
    favoritePint,
    filters.drinkBrand,
    filters.drinkCategory,
    filters.drinkSubtype,
    filters.requireCocktails,
    filters.topShelfOnly,
    personaLensId,
    venueKindVisibility,
  ]);
  const changeExperienceLens = useCallback(
    (next: MapExperienceLensValue) => {
      setExperienceLens(next);
      if (next === "all") {
        const saved = experienceLensRestoreRef.current;
        experienceLensRestoreRef.current = null;
        setExperienceLensHeldDrink(null);
        if (!saved) return;
        setFilters((current) => ({
          ...current,
          drinkCategory: saved.drinkCategory,
          drinkBrand: saved.drinkBrand,
          drinkSubtype: saved.drinkSubtype,
          topShelfOnly: saved.topShelfOnly,
          requireCocktails: saved.requireCocktails,
        }));
        setVenueKindVisibility(saved.venueKindVisibility);
        setPersonaLensId(saved.personaLensId);
        setFavoritePintState(saved.favoritePint);
        if (saved.favoritePint) persistFavoritePint(saved.favoritePint);
        else clearFavoritePint();
        return;
      }
      // Only the first step out of All captures: hopping between two views must
      // not overwrite the snapshot with the stood-down state.
      if (!experienceLensRestoreRef.current) {
        experienceLensRestoreRef.current = experienceLensLiveRef.current;
        setExperienceLensHeldDrink(experienceLensLiveRef.current);
      }
      setFavoritePintState(null);
      clearFavoritePint();
      setPersonaLensId(null);
      setMobileLayersTab("layers");
      setFilters((current) => ({
        ...current,
        drinkCategory: "",
        drinkBrand: "",
        drinkSubtype: "",
        topShelfOnly: false,
        requireCocktails: false,
      }));
      setVenueKindVisibility((current) =>
        next === "food"
          ? { ...current, food: true, restaurant: true }
          : {
              ...current,
              pub: true,
              bar: true,
              food: true,
              restaurant: true,
            },
      );
      if (next === "no-alcohol") loadNoAlcoholPriceIndex();
    },
    [setExperienceLens, setFavoritePintState, setVenueKindVisibility, loadNoAlcoholPriceIndex, setFilters],
  );

  useEffect(() => {
    const seeded = parseMapExperienceLensParam(
      new URLSearchParams(currentSearch()).get(MAP_EXPERIENCE_LENS_URL_PARAM),
    );
    // Defer setState out of the effect body (react-hooks/set-state-in-effect).
    if (seeded && seeded !== "all") {
      void Promise.resolve().then(() => changeExperienceLens(seeded));
    }
  }, [changeExperienceLens]);

  function adoptWalkDrink(linked: typeof filters, style: AltCrawlStyle) {
    changeExperienceLens("all");
    setAltStyle(style);
    setFilters((current) => filtersForLinkedPlan(current, linked));
  }

  function changeDrinkChip(chip: Parameters<typeof pickMapDrinkChip>[0]) {
    selectMapDrink();
    pickMapDrinkChip(chip, { experienceLens, changeExperienceLens, changeFavoritePint, setFilters });
  }

  // Alcohol-free-first crawl style needs the same corroborated NA index as the
  // no-alcohol experience lens. Selecting the style (or restoring ?style=…)
  // must load it; otherwise scoreVenue's NA bias is always empty.
  useEffect(() => {
    if (filters.crawlStyle === "noAlcoholFirst") loadNoAlcoholPriceIndex();
  }, [filters.crawlStyle, loadNoAlcoholPriceIndex]);

  // Persona "Drink like..." lens. The picker sets filters.drinkCategory so the
  // lens RIDES the existing drink-category filter path (filterVenues +
  // pubsToGeoJSON) instead of forking a new pin pipeline; we only track WHICH
  // persona is active so the card can render. Conditions cross-link: personas
  // whose category fits tonight sort first (useTonightLaneCue reuses the
  // shared /api/tonight-conditions verdict, no duplicated weather rules).
  const tonightLaneCue = useTonightLaneCue(isLondon && londonWeatherCovers(mapViewport.center[1], mapViewport.center[0]));
  const personaTonightCategory = tonightLaneCue.category;

  const selectPersona = useCallback((persona: PersonaDrink | null) => {
    if (!persona) {
      setPersonaLensId(null);
      setFilters((current) => ({
        ...current,
        drinkCategory: "",
        drinkBrand: "",
        // A persona owns the whole drink lens, refinement included — leaving a
        // subtype behind would keep narrowing a lens the user just cleared.
        drinkSubtype: "",
        topShelfOnly: false,
        requireCocktails: false,
      }));
      return;
    }
    setPersonaLensId(persona.id);
    setFavoritePintState(null);
    // Non-alcoholic / uncovered orders (water, Cherry Coke, milk) would filter
    // the map to empty, so we leave the drink filter cleared and just show the
    // card, no lens dead-end. Everything else rides the drink-category path.
    const highlights = personaHighlightsPubs(persona);
    setFilters((current) => ({
      ...current,
      drinkCategory: highlights ? persona.drinkCategory : "",
      drinkBrand: "",
      drinkSubtype: "",
      topShelfOnly: false,
      requireCocktails: highlights && persona.drinkCategory === "cocktail",
    }));
  }, [setFavoritePintState, setFilters]);

  // The card shows while the active persona still owns the live drink lens.
  // Highlighting personas hold the card while their category is the active
  // filter; non-highlighting (non-alcoholic) personas hold it while no other
  // drink lens has taken over (drinkCategory stays cleared). Either way,
  // selecting a different lens by any control implicitly retires the card.
  const [activePersona, setActivePersona] = useState<PersonaDrink | null>(null);
  useEffect(() => {
    if (!personaLensId) return;
    let cancelled = false;
    void findPersonaByIdAsync(personaLensId)
      .then((persona) => {
        if (cancelled) return;
        if (!persona) {
          setActivePersona(null);
          return;
        }
        const owns = personaHighlightsPubs(persona)
          ? persona.drinkCategory === filters.drinkCategory
          : filters.drinkCategory === "";
        setActivePersona(owns ? persona : null);
      })
      .catch(() => {
        if (!cancelled) selectPersona(null);
      });
    return () => {
      cancelled = true;
    };
  }, [filters.drinkCategory, personaLensId, selectPersona]);

  const personaForCard = useMemo(() => {
    if (!personaLensId || !activePersona || activePersona.id !== personaLensId) {
      return null;
    }
    const owns = personaHighlightsPubs(activePersona)
      ? activePersona.drinkCategory === filters.drinkCategory
      : filters.drinkCategory === "";
    return owns ? activePersona : null;
  }, [activePersona, filters.drinkCategory, personaLensId]);

  useEffect(() => {
    if (!personaLensId) return;
    let cancelled = false;
    void loadPersonaDrinksModule().catch(() => {
      if (!cancelled) selectPersona(null);
    });
    return () => {
      cancelled = true;
    };
  }, [personaLensId, selectPersona]);

  // Flip "Saved only". Re-read the saved set from localStorage on every toggle
  // (event handler, not an effect) so a venue saved elsewhere this session is
  // reflected the moment the filter is turned on — no stale set, no reload.
  const changeSavedOnly = useCallback((next: boolean) => {
    if (next) void readSavedVenueIds().then(setSavedIds);
    setSavedOnly(next);
  }, [setSavedIds, setSavedOnly]);

  const handleTonightOpportunityClick = useCallback(
    (op: ThingsToDoOpportunity) => {
      const label = op.place?.name?.trim() || op.title.trim();
      if (!label) return;
      const venueId = venueIdByNormalisedName.get(normaliseTonightVenueLookup(label));
      if (venueId) return selectVenue(venueId);
      setSearchPickedVenueId("");
      setFilters((current) => ({ ...current, query: label }));
    },
    [selectVenue, venueIdByNormalisedName, setFilters, setSearchPickedVenueId],
  );

  const dismissTonightOverlay = useCallback(() => {
    setTonightDismissed(true);
    setTonightOverlayVisible(false);
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem(TONIGHT_OVERLAY_DISMISSED_KEY, "1");
      } catch {
        // Best-effort; in-memory state still hides the chip for this session.
      }
    }
  }, []);

  // Dismiss the §4.5 onboarding overlay and remember it for the session. Event
  // handler, so setState is fine; the sessionStorage write is best-effort.
  const dismissOnboarding = useCallback(() => {
    setOnboardingDismissed(true);
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem(ONBOARDING_DISMISSED_KEY, "1");
      } catch {
        // sessionStorage can throw (private mode / quota) — the state flag alone
        // still closes the overlay for this render session.
      }
    }
  }, []);

  // G3: dismiss the band deep-link chip for this band id (session-scoped).
  const dismissBandChip = useCallback(() => {
    const id = activeBandId;
    if (!id) return;
    setDismissedBandIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem(bandChipDismissedKey(id), "1");
      } catch {
        // Best-effort; in-memory flag still closes the chip this session.
      }
    }
  }, [activeBandId]);

  const filteredVenueCount = filteredVenues.length;
  const filteredPubVenueCount = filteredPubVenues.length;
  const firstRouteId = firstIdOf(route);
  const firstFilteredVenueId = firstIdOf(filteredPubVenues);

  // --- Search fly-to / fit (map search was a dead end) --------------------
  // Typing a pub name narrowed the pin set but never moved the camera, so at
  // city zoom the matches simply vanished. Now: a single match flies to and
  // opens that venue (reusing selectVenue → the canvas cinematic + venue
  // sheet); multiple matches re-frame the camera onto the matched set via a
  // token the canvas watches. The live venue set is read through a ref so
  // unrelated churn (drops/signals) never yanks the camera; only a query
  // change drives a move.
  const [searchFitToken, setSearchFitToken] = useState(0);
  const [searchRecoveryToken, setSearchRecoveryToken] = useState(0);
  const [searchAreaNewsArea, setSearchAreaNewsArea] = useState<string | null>(null);
  // Arrival framing owns the initial query before the canvas is ready.
  // A keystroke releases that ownership for the typed-search move.
  const searchQueryCameraOwnedRef = useRef<string | null>(seed.filters.query.trim() || null);
  // Typed search opens or frames the pubs the search answers with, never one its cap rejects.
  const filteredVenuesRef = useRef(searchView.matches);
  useEffect(() => {
    filteredVenuesRef.current = searchView.matches;
  }, [searchView.matches]);
  const selectTopSearchMatch = useCallback(() => {
    const top = filteredVenuesRef.current[0];
    if (top) selectVenue(top.id);
  }, [selectVenue]);

  const trimmedMapQuery = filters.query.trim();
  useTypedSearchCamera({
    disabled: Boolean(ukPlaceArrival),
    query: searchMovesCamera(searchView.view) && !searchView.pricesLoading ? trimmedMapQuery : "",
    searchFieldFocused: mapSearchFieldFocused,
    searchOverlayOpen: mapOverlay === "search",
    venuesRef: filteredVenuesRef,
    ownedQueryRef: searchQueryCameraOwnedRef,
    selectVenue,
    setSearchRecoveryToken,
    setNearbyMapResult,
  });

  const focusMapSearch = useCallback(() => {
    const search = (document.getElementById("mobileMapSearchInput") ?? document.getElementById("mapSearchInput")) as HTMLInputElement | null;
    if (search) search.focus();
  }, []);

  const resetLogIntentFilters = useCallback(() => {
    setSavedOnly(false);
    void readSavedVenueIds().then(setSavedIds);
    setFilters((current) => ({
      ...seedCrawlState("").filters,
      ...(hasCategoryPriceIntent ? { drinkCategory: current.drinkCategory } : {}),
    }));
    closePlanning();
    focusMapSearch();
  }, [setSavedIds, setSavedOnly, closePlanning, focusMapSearch, hasCategoryPriceIntent, setFilters]);

  // #395 R1: clear only the search query and unfilter the map. Used by the
  // mobile active-search chip so a restored (or typed) query is never an
  // invisible filter. Leaves every other filter and the camera untouched.
  const changeMapSearchQuery = useCallback((query: string) => {
    setSearchPickedVenueId("");
    searchQueryCameraOwnedRef.current = null;
    setSearchAreaNewsArea(null);
    setFilters((current) => ({ ...current, query }));
  }, [setSearchPickedVenueId, setFilters]);

  const clearMapQuery = useCallback(() => {
    changeMapSearchQuery("");
  }, [changeMapSearchQuery]);

  const openComposerForLog = useCallback(() => {
    closePlanning();
    setVenueInitialTab("pints");
    setSheetSnap("full");
    setSheetDragY(null);
    dismissOnboarding();
    setComposerOpen(true);
    // The reader has already said the one thing they came to say, so what they
    // are owed on arrival is the price field rather than the top of the sheet.
    // A REVEAL and never a re-layout: the sheet renders exactly what it did,
    // and focus stays put so raising the keyboard is the reader's own next move
    // (lib/logIntentReveal.ts owns the wait, the selector and the behaviour).
    if (typeof document !== "undefined") {
      requestLogIntentReveal(document, browserPrefersReducedMotion());
    }
  }, [closePlanning, dismissOnboarding, setComposerOpen, setSheetDragY, setSheetSnap]);

  const pickLogNearbyVenue = useCallback(
    (venueId: string) => {
      setLogIntentFallbackVisible(false);
      selectVenue(venueId);
      if (!hasCategoryPriceIntent) openComposerForLog();
    },
    [hasCategoryPriceIntent, openComposerForLog, selectVenue, setLogIntentFallbackVisible],
  );

  // A tab tap leaves the sheet where the reader put it. The price form asks for room.
  const expandForComposer = useCallback(() => {
    if (!isMobileViewport()) return;
    setSheetSnap("full");
    setSheetDragY(null);
  }, [setSheetDragY, setSheetSnap]);

  useLogIntent({
    hasLogIntent: hasReactiveLogIntent,
    hasCategoryPriceIntent,
    loaded,
    firstFilteredVenueId,
    firstRouteId,
    selectedVenueId,
    selectedVenueResolvable,
    selectedVenueIsPub,
    selectVenue,
    openComposerForLog,
    basePubOpen,
    expandBasePrice: () => setSheetSnap("full"),
    setFallbackVisible: setLogIntentFallbackVisible,
  });

  // A picked price request belongs to the first pub it opened at, including
  // across that pub's sign-in gate and return. Reaching any other pub without
  // choosing it from the picker again retires it before that pub's inspector
  // can read it from the URL.
  const priceIntentVenueRef = useRef<string | null>(null);
  useEffect(() => {
    if (!hasCategoryPriceIntent) {
      priceIntentVenueRef.current = null;
      return;
    }
    if (!selectedVenueId) return;
    priceIntentVenueRef.current ??= selectedVenueId;
    if (priceIntentVenueRef.current !== selectedVenueId) clearLogIntent();
  }, [clearLogIntent, hasCategoryPriceIntent, selectedVenueId]);

  // Keyboard shortcuts: "/" focuses search. Escape enters the same Back owner
  // as browser, button, and gesture navigation.
  useMapKeyboardShortcuts({
    mobileViewport,
    planningOpen,
    selectedVenueId,
    onBack: () => surfaceBackRef.current(),
    onInterruptReveal: interruptVenueReveal,
    logIntentFallbackVisible,
    dismissLogIntent: clearLogIntent,
  });

  const toggleBuiltStop = useCallback((id: string) => {
    const venue = venueById.get(id);
    const pickable = !venue || isPubVenue(venue);
    if (pickable && !builtIds.includes(id)) trackEvent("stop_added", { surface: "map" });
    setBuiltIds((current) => {
      if (current.includes(id)) return current.filter((existing) => existing !== id);
      if (!pickable) return current;
      return [...current, id];
    });
    // A picked pub is a stop in the crawl the reader is BUILDING. The mode
    // used to stay "suggest", so the route the tap mapped was the suggested
    // six-stop crawl and the pill read "6-stop plan" over one picked pub
    // (verify-preview-4, J04); the built route is only read in build mode.
    setMode("build");
    mapRoute();
    setActiveCrawl(null); // a manual stop change is no longer "the curated crawl"
  }, [builtIds, setActiveCrawl, setBuiltIds, setMode, mapRoute, venueById]);

  // Reverse the hand-built route: start from the opposite end. Event handler, so
  // setState is fine; URL-sync picks up the new builtIds order automatically.
  const reverseRoute = useCallback(() => {
    setBuiltIds((current) => [...current].reverse());
    mapRoute();
    setActiveCrawl(null);
  }, [setActiveCrawl, setBuiltIds, mapRoute]);

  const clearBuilt = useCallback(() => {
    setBuiltIds([]);
    hideRoute();
    setActiveCrawl(null);
    // Explicit Clear also drops a copy that older builds left behind.
    if (typeof window !== "undefined") window.localStorage.removeItem(BUILT_STORAGE_KEY);
  }, [setActiveCrawl, setBuiltIds, hideRoute]);

  // Trust fix (§4.3): a pin tap INSPECTS ONLY, in both modes. It never mutates
  // the crawl — otherwise browsing pubs in build mode silently adds/removes
  // stops and destroys a carefully-built route. The crawl is mutated ONLY via
  // the explicit Add/Remove button in VenueInspector (which calls toggleBuiltStop).
  const handleVenueClick = useCallback(
    (id: string, pinPrice?: string | null) => {
      // W1: a pin carrying a What's-On badge was tapped → badge_tap (the typed
      // rail's map-badge signal). Silent for pins without a tonight badge.
      if (whatsOnTonight.summary.has(id)) trackEvent("badge_tap");
      // Opening a pub is the first-visit answer, the same as moving the map.
      dismissMapFirstVisitArrivalOnMapUse();
      const venue = pinPrice !== undefined ? venueById.get(id) : undefined;
      if (mobileViewport && !ukPlaceArrival && venue && mapSurfaceRef.current.surface.kind === "none") {
        setExplorePin({ id, name: venue.name, latitude: venue.latitude, longitude: venue.longitude, isPub: isPublicRankablePub(venue), area: venue.locality || venue.primaryBorough || undefined, price: pinPrice ?? undefined, open: () => selectVenue(id) });
      } else {
        selectVenue(id);
      }
    },
    [setExplorePin, mobileViewport, selectVenue, ukPlaceArrival, venueById, whatsOnTonight.summary],
  );

  const openCuratedCrawl = useCallback(
    (crawl: CuratedCrawl) => {
      if (crawl.placeStoryBandId === activeBandId) dismissBandChip();
      setMode("build");
      setBuiltIds(crawl.venueIds);
      mapRoute();
      setFilters((current) => filtersForCuratedCrawl(current, crawl));
      setAltStyle(crawl.altStyle ?? "pint"); // "kind of night" label for copy
      setActiveCrawl(crawl); // its blurb shows under the route title until mutated
      if (crawl.walk) openPlanning(); else showLoadedRoute(crawl.venueIds[0] ?? "");
      dismissOnboarding(); // picking a crawl from the overlay closes + remembers it
    },
    [
      activeBandId, dismissBandChip,
      dismissOnboarding,
      setActiveCrawl,
      setAltStyle,
      setBuiltIds,
      setFilters,
      setMode,
      mapRoute,
      showLoadedRoute, openPlanning,
    ],
  );
  const loadCuratedCrawl = useCallback((crawl: CuratedCrawl) => { nextCameraRequestToken(); return replaceRoute(crawl.name, crawl.venueIds, () => openCuratedCrawl(crawl)); }, [openCuratedCrawl, replaceRoute]);

  // Issue #15: "Start a crawl here" from a landmark card. The canvas hands us the
  // nearest pub ids (2-3, already resolved via lib/haversine); we drop them into
  // Build mode exactly like a curated crawl so the URL (?mode=build&pubs=…) makes
  // it shareable. No new mechanism — this reuses the curated-crawl path.
  // Issue #15 landmark → journey actions (see useLandmarkJourney above).
  const { startCrawlFromPubs, askPubmaxxerAtPub } = useLandmarkJourney({
    selectVenue,
    showLoadedRoute,
    dismissOnboarding,
    setMode,
    setBuiltIds,
    mapRoute,
    setActiveCrawl,
    replaceRoute,
    setPlanningOpen: (open) => {
      if (open) openPlanning();
      else closePlanning();
    },
  });

  // "Pubs near me": ask for location, build a crawl from the nearest matching
  // venues. Event handler (not an effect) so setState here is fine. Degrades
  // gracefully — feature-detect geolocation, catch denial, never throws.
  const requestVenueLocation = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocationRequestStatus("unavailable");
      return;
    }

    setLocationRequestStatus("requesting");
    requestCurrentPosition(
      (position) => {
        setVenueJourneyLocation({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        });
        latchMapReaderLocationWatch();
        setLocationRequestStatus("idle");
      },
      () => {
        setLocationRequestStatus("unavailable");
      },
      { enableHighAccuracy: false, timeout: 5000, maximumAge: 60_000 },
    );
  }, []);

  const clearVenueLocation = useCallback(() => {
    setVenueJourneyLocation(null);
    setLocationRequestStatus("idle");
  }, []);

  const { startNearbyCrawl, runNearMe, showNearbyMap, updateNearMe } = useNearMeRequests({
    cityId,
    stopCount: filters.stopCount,
    answeredLocation: nearbyMapResultForView?.location ?? null,
    invalidatePrivateCamera,
    setNearbyError,
    setNearbyLoading,
    setUserLocation,
    setNearbyRequestToken,
    setPendingNearMeRequest,
    openChooseAreaRef, openPlanning, replaceRoute,
  });

  const mapCurrentRoute = useCallback(() => {
    if (route.length < 2 && !curatedWalk) return;
    trackEvent("route_opened", { surface: "map" });
    mapRoute();
    dismissOnboarding();
    if (isMobileViewport()) exitPlanning();
  }, [route.length, curatedWalk, exitPlanning, dismissOnboarding, mapRoute]);

  const checkLastTrainAtRouteEnd = useCallback(() => {
    const finalStop = route[route.length - 1];
    if (!finalStop) return;
    closePlanning();
    selectVenue(finalStop.id, "getting-home");
  }, [closePlanning, route, selectVenue]);

  // The venue sheet is open for a curated venue OR for a tapped base pub; both
  // fill the same drawer/sheet, so every open/close/snap path stays one path.
  const detailOpen = mapSelection.detailOpen;
  useLogIntentRevealScope(detailOpen, pintDrops.composerOpen);
  const activeNightArea = useMemo(() => nightAreaForMapQuery(cityId, filters.query) ??
    (!filters.query.trim() && plannedNightArea ? getNightArea(plannedNightArea) : null),
  [cityId, filters.query, plannedNightArea]);
  const suggestedPlanArea = useMemo(
    () => activeNightArea ?? nearestNightAreaForViewport(cityId, mapViewport.center),
    [activeNightArea, cityId, mapViewport.center],
  );
  // The phone planner opens on this area, so a view centred on an area we have
  // not checked falls to the nearest one a crawl can be planned in. An area the
  // reader named themselves stays as named. With no crawl-ready area at all the
  // planner opens with none chosen.
  const phonePlanArea = useMemo(
    () => activeNightArea ?? nearestRouteReadyNightArea(cityId, mapViewport.center),
    [activeNightArea, cityId, mapViewport.center],
  );
  const venuesById = useMemo(
    () => new Map(filteredPubVenues.map((venue) => [venue.id, venue])),
    [filteredPubVenues],
  );
  // The Area button's live label: the Night Area whose region holds the map
  // centre. Recomputes only when the viewport settles (moveend drives
  // mapViewport), so panning updates it without a separate debounce timer.
  const centreArea = useMemo(
    () => areaUnderCentre(cityId, mapViewport.center),
    [cityId, mapViewport.center],
  );
  // The place the top bar is allowed to NAME. Narrower than centreArea, which
  // answers "nearest area" for the sheet's pub list: a name printed in the bar
  // is a claim about what is on screen, so a view spanning several areas earns
  // no area name and the bar says the city instead.
  const claimedArea = useMemo(
    () => areaClaimedByViewport(cityId, mapViewport.center, mapBounds),
    [cityId, mapBounds, mapViewport.center],
  );
  // Where the Area sheet's row distances are measured from. A granted location
  // is the reader's own point, and only then may a row say "away". With none,
  // the map centre is all we have and the rows name it.
  const areaSheetDistanceFrom = useMemo<AreaDistanceFrom>(
    () =>
      userLocation
        ? { point: [userLocation.lng, userLocation.lat], origin: "reader" }
        : { point: mapViewport.center, origin: "map" },
    [mapViewport.center, userLocation],
  );
  // Area button "go somewhere else": bump a token to fly the canvas camera.
  const { selectRouteStop, selectedWalkStopId, selectedWalkStopToken } = useCuratedWalkFocus(curatedWalk, selectVenue, setAreaFocus, setPlannerSheetSnap, retireMapSurfaces);
  /**
   * The ONE way the camera is deliberately moved to another place.
   *
   * A Near me answer is a membership over the painted map (see
   * lib/mapNearbyMembership.ts), so it stops describing the screen the moment
   * the reader goes somewhere else on purpose. Every such move drops it here
   * rather than at one of its call sites: the Area sheet's "go somewhere else",
   * a choose-area pick and a map-search area or place select are the same act,
   * and a membership left held paints the new area with whichever of those
   * twenty pins happen to be in frame - usually none - while the sheet beside
   * it lists that area's pubs, so the two disagree about the same place.
   */
  const moveMapCameraTo = useCallback(
    (camera: Parameters<typeof nextAreaCameraFocus>[0], persist = true) => {
      beginPlace(persist ? camera.center : null);
      if (persist) cameraOwnership.beginPublicPlace(camera.center, camera.zoom);
      else cameraOwnership.invalidate();
      setNearbyMapResult(null);
      // A deliberate move is the reader taking the camera, exactly as a
      // gesture is (dismissAmbientBanners claims it the same way). claimMapCamera
      // sets the flag FIRST because its cancellation cannot do it: cancelOpeningLocation
      // early-returns once the location has already resolved
      // (openingLocationCancellationAfterAttempt). Two readers of this ref then
      // hold the pick. The opening-location mint effect bails on it. So do both
      // readMapResume callbacks, whose snapshot otherwise lands as a jumpTo in
      // PubMapCanvas long after the pick and throws the reader back to the
      // viewport they arrived on - the reachable yank this closes. MapLibre
      // 6.10.0 readies the map early enough to widen that window.
      claimMapCamera();
      setAreaFocus(nextAreaCameraFocus(camera));
    },
    [beginPlace, setNearbyMapResult, cameraOwnership, claimMapCamera, setAreaFocus],
  );
  useMapQueryArrival({
    arrivalSearch, currentQuery: trimmedMapQuery, mapReady: mapCanvasReady, selectedVenueId,
    matchCount: filteredVenues.length, localities, readerActed: mapCameraTouchedRef,
    claimQuery: useCallback((query: string) => { searchQueryCameraOwnedRef.current = query; }, []),
    setSearchFitToken, moveMapCameraTo,
  });
  const flyToPriceArea = useCallback(({ lng, lat }: MapPriceArea) => moveMapCameraTo({ center: [lng, lat], zoom: PIN_MIN_ZOOM }, false), [moveMapCameraTo]);
  const flyToArea = useCallback(
    (option: AreaElsewhereOption, persist = true) =>
      // Localities carry a slightly deeper zoom; areas/boroughs keep the default.
      moveMapCameraTo({ center: option.center, zoom: option.zoom ?? 14 }, persist),
    [moveMapCameraTo],
  );

  // The first-run journey's handoff. The phone planner reads it itself
  // (MobilePlanActivation). The desktop map has no area picker or Max each, so
  // the budget becomes the pint price cap and the patch becomes the camera.
  const desktopHandoffAppliedRef = useRef(false);
  useEffect(() => {
    if (desktopHandoffAppliedRef.current || mobileViewport || !loaded || !isLondon) return;
    const held = readPlannerHandoff();
    if (!held) return;
    desktopHandoffAppliedRef.current = true;
    clearPlannerHandoff();
    const { maxPrice, center } = desktopHandoffMoves(held);
    queueMicrotask(() => {
      if (maxPrice !== null) setFilters((current) => ({ ...current, maxPrice }));
      if (center) moveMapCameraTo({ center, zoom: 14 }, false);
    });
  }, [isLondon, loaded, mobileViewport, moveMapCameraTo, setFilters]);

  // The Area sheet target set by a map-search select: a modelled area (shown
  // as-is) or an ad-hoc locality/borough ring. null = the Area button, which
  // falls back to the area under the map centre.
  const [searchAreaTarget, setSearchAreaTarget] = useState<
    | { kind: "area"; area: NightArea }
    | ({ kind: "place" } & AreaSheetPlaceFocus)
    | null
  >(null);
  // Open the phone area sheet after the fly. Clear the timer on a new action.
  const areaSheetOpenTimer = useRef<number | null>(null);
  const clearAreaSheetTimer = useCallback(() => {
    if (areaSheetOpenTimer.current !== null) {
      window.clearTimeout(areaSheetOpenTimer.current);
      areaSheetOpenTimer.current = null;
    }
  }, []);
  useEffect(() => clearAreaSheetTimer, [clearAreaSheetTimer]);

  // Map-search area/locality/borough select — the owner-specified journey:
  // the dropdown CLOSES, the map flies there, and the pubs there are DISPLAYED
  // as the camera settles. All three, in order. (A pub select is handled by
  // selectVenue, which already collapses search and opens the venue card.)
  const selectSearchArea = useCallback(
    (option: MapSearchAreaOption) => {
      const journey = planAreaSelect(option);
      // The area owns the camera after this pick. Clear the old query token too,
      // or a later identical query is incorrectly treated as already handled.
      searchQueryCameraOwnedRef.current = null;
      setFilters((current) => ({ ...current, query: "" }));
      setSearchAreaNewsArea(option.areaNewsArea || null);
      moveMapCameraTo({
        center: journey.camera.center,
        zoom: journey.camera.zoom,
      });
      const target = journey.target;
      const areaUrl = new URL(window.location.href);
      areaUrl.searchParams.delete("q");
      areaUrl.searchParams.delete("sel");
      if (target.kind === "area" && getNightAreasForCity(cityId).some((area) => area.slug === target.slug)) {
        areaUrl.searchParams.set("area", target.slug);
      } else {
        areaUrl.searchParams.delete("area");
      }
      window.history.replaceState(window.history.state, "", `${areaUrl.pathname}${areaUrl.search}${areaUrl.hash}`);
      // Every explicit search-area pick is a new named map area, so it replaces
      // any older remembered area before the chip renders. The pure transition
      // carries the public search centre; viewer location never reaches it.
      rememberMapChosenAreaSelection({ cityId, ...journey.rememberedArea });
      if (target.kind === "place") {
        setSearchAreaTarget({ kind: "place", name: target.name, center: target.center, radiusKm: target.radiusKm });
      } else {
        const area = getNightAreasForCity(cityId).find((a) => a.slug === target.slug) ?? null;
        setSearchAreaTarget(area ? { kind: "area", area } : null);
      }
      // 3. Collapse the search UI now (unmounts the input → keyboard closes,
      //    suggestions panel gone) via a direct set so it survives the auto-open
      //    below (changeMapOverlay would clear the pending target + timer).
      clearLogIntent();
      setMapOverlay("none");
      // Open the phone sheet as the camera settles.
      clearAreaSheetTimer();
      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
      areaSheetOpenTimer.current = window.setTimeout(() => {
        areaSheetOpenTimer.current = null;
        if (mobileViewport) setMapOverlay("area");
      }, areaSheetOpenDelay(reduced));
    },
    [cityId, clearAreaSheetTimer, clearLogIntent, mobileViewport, moveMapCameraTo, setFilters],
  );
  const selectNamedAreaArrival = useCallback((area: NightArea) => {
    const option = areaElsewhereOptions(cityId).find((option) => option.slug === area.slug);
    if (!option) return;
    selectSearchArea({ ...option, areaNewsArea: area.slug, kind: "area" });
  }, [cityId, selectSearchArea]);
  useNamedMapAreaArrival({
    area: namedAreaArrival,
    ready: mapCanvasReady && loaded,
    readerActed: mapCameraTouchedRef,
    onSelect: selectNamedAreaArrival,
  });
  // §4.8: picking a search result records the typed "map-search" origin, unlike
  // a browse pin tap. The current search input text is NOT proof of origin — only
  // an explicit result selection through this seam is.
  const selectVenueFromSearch = useCallback(
    (id: string, targetCityId?: CityId) => {
      // The reader picked a pub for this query, so the deferred typed-search
      // move must not fit the whole matched set over their choice on blur.
      searchQueryCameraOwnedRef.current = trimmedMapQuery;
      if (targetCityId && targetCityId !== cityId) {
        // Full navigation resets city-specific map state before the target city loads.
        const params = new URLSearchParams({ sel: id });
        if (hasCategoryPriceIntent && priceIntentVenueRef.current === null) {
          if (mapDrinkLensCategory) params.set("drink", mapDrinkLensCategory);
          params.set("contribute", "price");
        }
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        leaveMap(getCity(targetCityId).displayName, () => window.location.assign(`${cityMapShareUrl(targetCityId)}?${params}`));
        return;
      }
      setSearchPickedVenueId(id);
      selectVenue(id, "overview");
    },
    [setSearchPickedVenueId, cityId, hasCategoryPriceIntent, leaveMap, mapDrinkLensCategory, selectVenue, trimmedMapQuery],
  );
  const selectUkBasePubFromSearch = useCallback(
    (pub: UkBasePub) => {
      searchQueryCameraOwnedRef.current = trimmedMapQuery;
      setSearchPickedVenueId(pub.id);
      setSelectedBasePub(pub);
      selectVenue(pub.id, "overview");
    },
    [selectVenue, setSearchPickedVenueId, trimmedMapQuery],
  );
  const selectPlaceFromSearch = useCallback(
    (place: PlaceSuggestion) => {
      searchQueryCameraOwnedRef.current = trimmedMapQuery;
      // Already on that curated city guide → fly in place (no remount).
      if (place.placeKind === "curated" && place.cityId === cityId) {
        moveMapCameraTo({ center: place.center, zoom: place.flyZoom });
        clearLogIntent();
        setMapOverlay("none");
        searchQueryCameraOwnedRef.current = null;
        setSearchAreaNewsArea(null);
        setFilters((current) => ({ ...current, query: "" }));
        return;
      }
      // Uncovered / other-city arrivals must full-load so PubMap remounts with
      // the server-resolved placeArrival (frozen at mount). Soft push would
      // leave the old arrival banner and emptied venues.
      leaveMap(place.name, () => window.location.assign(place.href));
    },
    [cityId, clearLogIntent, leaveMap, moveMapCameraTo, trimmedMapQuery, setFilters],
  );
  const selectCityFromSearch = useCallback(
    (targetCityId: CityId) => {
      if (targetCityId === cityId) {
        setMapOverlay("none");
        changeMapSearchQuery("");
        return;
      }
      leaveMap(getCity(targetCityId).displayName, () => window.location.assign(cityMapShareUrl(targetCityId)));
    },
    [changeMapSearchQuery, cityId, leaveMap],
  );
  // Prefetch the national place index once the reader is typing a place-shaped
  // query, or already on a national / uncovered surface that needs it.
  useEffect(() => {
    if (ukPlaces.length > 0) return;
    if (
      ukNationalBrowse ||
      ukPlaceArrival ||
      trimmedMapQuery.length >= TYPED_SEARCH_MIN_QUERY
    ) {
      void loadUkPlaces();
    }
  }, [
    loadUkPlaces,
    trimmedMapQuery.length,
    ukNationalBrowse,
    ukPlaceArrival,
    ukPlaces.length,
  ]);
  const limitedCoverageSearch = arrival.limitedCoverage;
  const searchedBrand = isLondon && activeLensPrices === null && searchView.view.beer ? findBrand(searchView.view.beer.id)?.brand : undefined;
  const compareSearchedBeer = useCallback(() => {
    if (searchedBrand) compareDrinkRef.current({ brandId: searchedBrand.id, label: searchedBrand.label });
  }, [searchedBrand]);
  function mapSearchPropsForCoverage() {
    return {
      cityId,
      query: filters.query,
      onQueryChange: changeMapSearchQuery,
      venues: limitedCoverageSearch ? NO_SEARCH_VENUES : searchVenues,
      drinkCategory: filters.drinkCategory, drinkPrices: experienceLens === "all" ? drinkLensPrices : null,
      localities: limitedCoverageSearch ? NO_LOCALITIES : localities,
      places: ukPlaces,
      includeLocalResults: !limitedCoverageSearch,
      ukBasePubs: residentUkBasePubs,
      userLocation,
      mapCenter: mapViewport.center,
      onSelectVenue: selectVenueFromSearch,
      priceResults: searchView.priceRows && <MapSearchPriceResults rows={searchView.priceRows} laneLabel={drinkLaneLabel(activeMapDrinkLane)} beerLabel={searchView.beerLabel} loading={searchView.pricesLoading} underGbp={searchView.view.underGbp} banded={activeLensPrices === null} onSelectVenue={selectVenueFromSearch} onCompare={searchedBrand ? compareSearchedBeer : undefined} />,
      onSelectUkBasePub: selectUkBasePubFromSearch,
      onSelectPlace: selectPlaceFromSearch,
      onSelectCity: selectCityFromSearch, leaveMap,
      onFlyToArea: selectSearchArea,
      onSubmitQuery: limitedCoverageSearch ? undefined : selectTopSearchMatch,
    } satisfies Omit<MapSearchSuggestProps, "id" | "mode" | "placeholder" | "onClose">;
  }
  const sharedMapSearchProps = mapSearchPropsForCoverage();

  const applyGeneratedMobilePlan = useCallback((generated: GeneratedMobilePlan) => {
    const ids = generated.stops.map((stop) => stop.venueId);
    changeExperienceLens("all");
    setPersonaLensId(null);
    const lane = generatedMapDrinkLane(generated.context);
    if (lane !== DEFAULT_DRINK_LANE) setFavoritePintState(null);
    setFilters((current) => applyDrinkLane({ ...current, query: withoutSearchDrinkWords(current.query) }, lane === "other" ? DEFAULT_DRINK_LANE : lane, { clearRefinements: true }));
    setAltStyle("pint");
    loadPlan(ids, () => activateGeneratedPlan(generated.context.nightArea, ids, unpricedPlanDrink(generated.context)));
    markPalRouteActivation();
    setActiveCrawl(null);
    if (generated.context.nightArea) {
      trackEvent("night_description_submitted", {
        area: generated.context.nightArea,
        daypart: generated.context.daypart,
      });
    }
  }, [setFavoritePintState, activateGeneratedPlan, loadPlan, changeExperienceLens, setActiveCrawl, setAltStyle, setFilters]);
  const activeNightAreaSlug = nightAreaSlugOf(activeNightArea);
  const mobileShellState: MobileShellState = {
    overlay: coordinatedMobileOverlay,
    viewport: mapViewport,
    selectedVenueId: selectedVenueId || null,
    cityId,
    nightArea: activeNightAreaSlug,
  };

  const changeMapOverlay = useCallback((next: MapOverlay) => {
    setChooseAreaOpening(false);
    setExplorePin(undefined);
    // Leaving the phone "Choose a pub" sheet leaves the Drop flow (D4).
    if (next !== "moment" && !(next === "search" && hasCategoryPriceIntent)) clearLogIntent();
    const phone = isMobileViewport();
    claimMapSurface({ type: "overlay", overlay: next, phone });
    if (phone && next !== "none") closeComposer();
    // A manual overlay change (X, the Area button, any chip) cancels a pending
    // search auto-open and drops its searched target, so the Area button always
    // shows the area under the map centre — never a stale search result.
    clearAreaSheetTimer();
    setSearchAreaTarget(null);
    setMapOverlay(next);
  }, [setExplorePin, claimMapSurface, clearAreaSheetTimer, clearLogIntent, closeComposer, hasCategoryPriceIntent]);

  const openChooseArea = useCallback((locationNote?: string | null, openingFlow = false) => {
    setChooseAreaLocationNote(locationNote ?? null);
    // The sheet takes the sentence, so the floating alert lets go of it: two
    // copies of one refusal, one painted over the other, read as two faults.
    if (locationNote) setNearbyError(null);
    changeMapOverlay("choose-area");
    setChooseAreaOpening(openingFlow);
  }, [changeMapOverlay, setNearbyError]);

  useEffect(() => {
    openChooseAreaRef.current = openChooseArea;
  }, [openChooseArea]);

  const handleChooseAreaPick = useChooseDestination({
    cityId, completeRef: surfaceCompleteRef, close: changeMapOverlay, clearNote: setChooseAreaLocationNote,
    nearMe: showNearbyMap, selectArea: selectSearchArea, leaveMap,
  });

  const chooseAreaSheet = useMemo(
    () => (
      <ChooseAreaSheet
        cityId={cityId}
        venues={pubVenues}
        localities={localities}
        completeCountSlugs={completeCountSlugs}
        locationNote={chooseAreaLocationNote}
        locationBusy={nearbyLoading}
        showOpeningProgress={chooseAreaOpening}
        onPick={handleChooseAreaPick}
        spots={{ candidate, onSaved: () => { dismiss(); beginPlace(null); }, onReturn: (view) => {
          surfaceCompleteRef.current("choose-area");
          changeMapOverlay("none");
          dismiss();
          moveMapCameraTo({ ...view, padded: !!view.openingPadding }, false);
          beginPlace(view.center);
        } }}
        drinkLane={activeMapDrinkLane}
        noAlcoholView={experienceLens === "no-alcohol"}
        onShowDrink={(saved) => {
          if (saved.kind === "zero-proof") changeExperienceLens("no-alcohol");
          else {
            if (experienceLens !== "all") changeExperienceLens("all");
            changeDrinkLane(saved.category);
          }
        }}
      />
    ),
    [
      chooseAreaLocationNote,
      chooseAreaOpening,
      cityId,
      completeCountSlugs,
      handleChooseAreaPick, candidate, dismiss, beginPlace, changeMapOverlay, moveMapCameraTo,
      localities,
      nearbyLoading,
      pubVenues,
      activeMapDrinkLane,
      experienceLens,
      changeExperienceLens,
      changeDrinkLane,
    ],
  );

  // A remembered area names the chip only while the view is over it.
  const mapChosenAreaInView = useRememberedAreaInView(mapChosenArea, mapBounds, mapViewport.center, userLocation);
  const mapChipLabel = mapChipLabelFor({
    mapChosenArea,
    mapChosenAreaInView,
    cityId,
    ukPlaceArrival,
    claimedArea,
    mapContextName,
  });
  const cityStatusArea = cityStatusAreaFor({
    mapChipLabel,
    mapChosenArea,
    bounds: mapBounds,
    viewCenter: mapViewport.center,
    viewer: userLocation,
    claimedArea,
  });

  // ── Where the reader is, and how they get out ────────────────────────────
  // Every Map panel used to carry its own close and nothing else, so a reader
  // who opened three of them could shut the top one and land somewhere they
  // never chose. One navigation owner records direct open intents, follows the
  // derived visible surface as a safety net, and gives every panel one Back and
  // Home contract.
  const mapSurfaceId: MapSurfaceId = mapSurfaceIdFor(
    coordinatedMobileOverlay, mapListOpen,
  );
  const mapSurfaceTitle = mapSurfaceTitleFor({
    mapSurfaceId,
    basePubOpen,
    basePub: selectedBasePub,
    selectedVenue: selectedCoffeeCafe ?? selectedVenue,
    detailLabel: selectedVenueLabels.detailLabel,
    landmarkName: activeLandmark?.name ?? null,
    sheetTitles: MAP_SHEET_TITLES,
  });
  const mapSurfaceState = useMapSurfaceState({
    venueTab: venueInitialTab,
    venueId: selectedVenueId,
    areaTarget: searchAreaTarget,
    layersTab: mobileLayersTab,
    landmarkId: activeLandmarkId,
    pricePicker: pricePickerOpen,
    cameraOwnership,
    viewport: mapViewport,
  });
  const closeMapSurfaces = useCallback(() => {
    const searchPick = !routePending && routeForMap.length < 2 && selectedVenueId === searchPickedVenueId && filters.query.trim()
      ? venueById.get(searchPickedVenueId)
      : null;
    if (searchPick) {
      moveMapCameraTo({ center: [searchPick.longitude, searchPick.latitude], zoom: 14.5 });
    }
    clearAreaSheetTimer();
    setSearchAreaTarget(null);
    closeComposer();
    setMapOverlay("none");
    setSelectedVenueId("");
    releasePlannerMode(Boolean(curatedWalk)); setPlanningOpen(false);
    setMapListOpen(false);
    setActiveLandmarkId("");
  }, [setMapListOpen, clearAreaSheetTimer, closeComposer, filters.query, moveMapCameraTo, curatedWalk, releasePlannerMode, routePending, routeForMap.length, searchPickedVenueId, selectedVenueId, setPlanningOpen, setSelectedVenueId, venueById]);
  const closeEverySurface = useCallback(() => {
    clearLogIntent();
    closeMapSurfaces();
  }, [clearLogIntent, closeMapSurfaces]);

  const restoreMapSurface = useCallback(
    (entry: SurfaceEntry<MapSurfaceState> | null) => {
      const held = entry?.state ?? EMPTY_MAP_SURFACE_STATE;
      if (entry?.id === "moment" && held.pricePicker) {
        closeMapSurfaces();
        restoreLogIntent();
        priceIntentVenueRef.current = null;
        setMapOverlay("moment");
        return;
      }
      closeEverySurface();
      if (!entry) return;
      if (entry.id === "venue") {
        // Restore the tab the reader left on, not the overview default.
        setVenueInitialTab((held.venueTab || "overview") as VenueTabRequest);
        setSelectedVenueRequestToken(nextCameraRequestToken());
        setSelectedVenueId(held.venueId);
        return;
      }
      if (entry.id === "planner") {
        setPlanningOpen(true);
        return;
      }
      if (entry.id === "venue-list") {
        setMapListOpen(true);
        return;
      }
      if (entry.id === "landmark") {
        // Back from a pub opened out of a story puts the story back.
        setActiveLandmarkId(held.landmarkId ?? "");
        return;
      }
      // A sheet. Its searched area target is part of what the reader had, so it
      // is put back BEFORE the sheet opens; changeMapOverlay drops it on purpose
      // and would undo the restore.
      setMobileLayersTab(
        (held.layersTab || "key") as "key" | "layers" | "prices" | "events" | "transit",
      );
      setSearchAreaTarget(
        (held.areaTarget ?? null) as
          | { kind: "area"; area: NightArea }
          | ({ kind: "place" } & AreaSheetPlaceFocus)
          | null,
      );
      setMapOverlay(entry.id as MapOverlay);
    },
    [setMapListOpen, setSelectedVenueRequestToken, closeEverySurface, closeMapSurfaces, restoreLogIntent, setPlanningOpen, setSelectedVenueId],
  );
  const mapSurfaceTrail = useMapSurfaceNavigation({
    arrivalSearch,
    surfaceId: mapSurfaceId,
    surfaceTitle: mapSurfaceTitle,
    surfaceState: mapSurfaceState,
    selectionHint,
    onRestore: restoreMapSurface,
    onReturnToMap: moveMapCameraTo,
    listViewport: mapViewport, listMap: liveMap, splitList: splitListShown(railViewport, mapCanvasErrored, mapCanvasUnavailable),
    mappedRouteActive: routeForMap.length > 0,
    mappedRoutePending: routePending,
    selectedVenueRequestToken,
    onVenueClose: setCloseVenueRequestToken,
    onHome: closeEverySurface,
    onSurfaceClose: syncLandedCrawlContext,
    landedEntry: landedWalkEntry,
  });
  const { compareDrink, onRetryPrices, ...phoneCompare } = usePhoneCompare(model, { base: ukBasePubListModel, pinsRevealed, onOverlay: changeMapOverlay, onHome: mapSurfaceTrail.home, onVenue: selectVenue, onBasePub: handleUkBasePubClick, onPrefetch: prefetchVenueDetail });
  const pairedPint = isPairedPint(coffeePilotLensOn, searchParams, selectedVenueId, mapSurfaceTrail.pairedPintVenueId);
  const {
    rejectSelection: rejectMapSelection,
    resolveSelection: resolveMapSelection,
  } = mapSurfaceTrail;

  // The cold restore could not open the base pub a link named, and the sheet
  // must never wait on a record that is not coming. A failed lookup is held the
  // way a curated one is: the selection, its Back entry and `sel` stay, the
  // sheet stays shut, and a reload asks again. An id the pack does not hold is
  // the alias effect's below to settle, because a successor may still own it.
  const handleUkBaseRestoreFailed = useCallback(
    (reason: UkBaseRestoreFailure, requestedId: string) => {
      setDetailStatusById((current) => new Map(current).set(requestedId, reason));
      if (reason === "unavailable") {
        setRetiredSelectionName(null);
        setSelectionNotice(ukBaseRestoreFailureNotice(reason));
      }
    },
    [],
  );
  // A `venue-osm-` id that neither the coffee pilot nor the London restaurants
  // can open (off the coffee lens or off the restaurant layer, not held, or not
  // read) has no sheet to open: let it go rather than hold a skeleton.
  useReleaseLondonVenueSelection(
    londonFoodPick.release,
    selectedVenueId,
    rejectMapSelection,
    setSelectedVenueId,
  );
  useLayoutEffect(() => {
    compareDrinkRef.current = compareDrink;
    surfaceBackRef.current = mapSurfaceTrail.back;
    surfaceCompleteRef.current = mapSurfaceTrail.complete;
    surfaceLeaveRef.current = mapSurfaceTrail.leave;
    surfaceOpenRef.current = mapSurfaceTrail.open;
    surfaceStateRef.current = mapSurfaceState;
  }, [compareDrink, mapSurfaceState, mapSurfaceTrail.back, mapSurfaceTrail.complete, mapSurfaceTrail.leave, mapSurfaceTrail.open]);

  // ── The landmark story ───────────────────────────────────────────────────
  // One body (components/map/LandmarkStoryBody.tsx) in the frame each width
  // already owns: the phone's shared bottom sheet, the desktop's left drawer.
  // The canvas used to pin its own card over the map, which on a phone sat
  // under the chip row, let pins bleed through its edges and hid its last
  // rows under the planning pill. The id is PubMap's, synced to ?landmark=;
  // the landmark itself is resolved above the overlay coordination, because
  // the story is a trail surface.
  const storyPubsNearby = useMemo(
    () => (activeLandmark ? nearestStoryPubs(activeLandmark, canvasVenues) : []),
    [activeLandmark, canvasVenues],
  );
  const storyAreaLine = useMemo(
    () =>
      activeLandmark
        ? landmarkAreaLine(nightAreaContaining(cityId, activeLandmark.coordinates))
        : null,
    [activeLandmark, cityId],
  );
  // A landmark pick is a reader's own tap on the map, so it takes the surface
  // the way a pin tap does: any open sheet leaves for it, and a venue pick in
  // turn retires the story on screen (PubMapCanvas retires it on selection)
  // while the trail keeps it, so Back from that pub is the story again.
  const closeEverySurfaceRef = useRef(closeEverySurface);
  useEffect(() => {
    closeEverySurfaceRef.current = closeEverySurface;
  }, [closeEverySurface]);
  const handleLandmarkSelect = useCallback(
    (landmark: { id: string } | null) => {
      if (landmark) closeEverySurfaceRef.current();
      setActiveLandmarkId(landmark?.id ?? "");
    },
    [],
  );
  const closeStory = useCallback(() => setActiveLandmarkId(""), []);
  const storyDrawerOpen = storyOpen && !planningOpen && !detailOpen;

  const reviewedOwnerId = reviewedLondonOwnerFor(selectedVenueId, selectedBasePub, venueById);
  useEffect(() => {
    if (!selectedVenueId || !isUkBaseId(selectedVenueId)) return;
    const requestedVenueId = selectedVenueId;
    let cancelled = false;
    void loadVenueAliasMaps().then((maps) => {
      if (cancelled) return;
      const successor = ukBaseSelectionSuccessor(maps, requestedVenueId, reviewedOwnerId);
      if (!successor) {
        if (selectedDetailStatus !== "missing") return;
        if (!maps.read) {
          handleUkBaseRestoreFailed("unavailable", requestedVenueId);
          return;
        }
        setRetiredSelectionName(null);
        setSelectionNotice(ukBaseRestoreFailureNotice("missing"));
        rejectMapSelection(requestedVenueId);
        setSelectedVenueId((current) => (current === requestedVenueId ? "" : current));
        return;
      }
      if (successor.kind === "curated") {
        resolveMapSelection(requestedVenueId, successor.venueId);
        if (sheetSnap === "peek") setSheetSnap("half");
        setSelectedVenueId((id) => (id === requestedVenueId ? successor.venueId : id));
        return;
      }
      setRetiredSelectionName(successor.name);
      setSelectionNotice("retired");
      rejectMapSelection(requestedVenueId);
      setSelectedVenueId((current) => (current === requestedVenueId ? "" : current));
    });
    return () => { cancelled = true; };
  }, [
    setSelectedVenueId, setSheetSnap, sheetSnap,
    handleUkBaseRestoreFailed,
    rejectMapSelection,
    resolveMapSelection,
    reviewedOwnerId,
    selectedVenueId,
    selectedDetailStatus,
  ]);

  const { savedAt: savedVenueCopyAt, retryDetail: retrySelectedVenueDetail } =
    useSelectedVenueDetail({
      selectedVenueId,
      detailById,
      setDetailById,
      setDetailStatusById,
      setSelectedVenueId,
      setSelectionNotice,
      resolveMapSelection,
    });

  useEffect(() => {
    const notice = mapSelectionNotice({
      loaded,
      selectedVenueId,
      resolvable: selectedVenueResolvable,
      ukBase: isRecordlessMapSelection(selectedVenueId),
      detailStatus: selectedDetailStatus,
    });
    if (!notice) return;
    const unresolvedVenueId = selectedVenueId;
    const retiredName = notice === "retired" ? selectedRetiredName : null;
    queueMicrotask(() => {
      setRetiredSelectionName(retiredName);
      setSelectionNotice(notice);
      if (notice === "lookup-failed") return;
      rejectMapSelection(unresolvedVenueId);
      setSelectedVenueId((current) => (current === unresolvedVenueId ? "" : current));
    });
  }, [
       setSelectedVenueId,
    loaded,
    rejectMapSelection,
    selectedDetailStatus,
    selectedRetiredName,
    selectedVenueId,
    selectedVenueResolvable,
  ]);

  useEffect(() => {
    // An uncovered-place arrival is a one-off destination, not a city session:
    // persisting its viewport under cityId reopened the town under full London
    // chrome, with no arrival banner, on the next clean /map visit.
    if (ukPlaceArrival) return;
    const camera = cameraOwnership.capture(mapViewport);
    saveMapSession({
      viewport: camera ? mapViewport : null,
      cameraProvenance: camera?.provenance ?? null,
      filters: storedFilters,
      cityId,
      nightArea: activeNightAreaSlug,
      selectedVenueId: selectedVenueId || null,
      poiHidden,
      openSheet: detailOpen
        ? "venue"
        : planningOpen
          ? "planner"
          : mapOverlay !== "none" && mapOverlay !== "search" && mapOverlay !== "moment"
            ? mapOverlay
            : null,
    });
  }, [activeNightAreaSlug, areaFocus, cameraOwnership, cityId, detailOpen, storedFilters, mapOverlay, mapViewport, planningOpen, poiHidden, selectedVenueId, ukPlaceArrival]);

  const [writeMapResume] = useState(() => createMapResumeWriter());
  useEffect(() => {
    if (
      ukPlaceArrival ||
      !isPersistableMapResumeViewport(
        !mapOpeningNeedsResolution || openingLocationResolved,
        mapBounds !== null,
      ) ||
      slimPins.length === 0 ||
      liveShardLoadStatusRef.current !== "ready" ||
      venueIndexFailed
    ) return;
    // The snapshot is a speed layer for the next visit, so it waits for idle
    // time instead of landing beside the next tap's frame.
    const camera = cameraOwnership.capture(mapViewport);
    return scheduleMapResumeWrite(() => writeMapResume(cityId, mapViewport, slimPins, Date.now(), camera));
  }, [liveShardLoadStatusRef, areaFocus, cameraOwnership, cityId, mapBounds, mapOpeningNeedsResolution, mapViewport, openingLocationResolved, slimPins, ukPlaceArrival, venueIndexFailed, writeMapResume]);

  // #215 a11y — the sheet's close button is the natural first stop for a
  // keyboard/AT user landing in a freshly-opened panel; on close (button,
  // Esc, or a fresh ?sel= navigating away) we hand focus back to whatever
  // triggered the open rather than dropping it to <body>.
  const drawerCloseButtonRef = useRef<HTMLButtonElement | null>(null);
  const detailDrawerRef = useRef<HTMLDivElement | null>(null);
  const detailWasOpenRef = useRef(false);
  // A deep link can open before the lazy drawer mounts and attaches its refs.
  const [detailDrawerMounted, setDetailDrawerMounted] = useState(false);
  const attachDetailDrawer = useCallback((node: HTMLDivElement | null) => {
    detailDrawerRef.current = node;
    setDetailDrawerMounted(node !== null);
  }, []);
  useLayoutEffect(() => {
    const wasOpen = detailWasOpenRef.current;
    detailWasOpenRef.current = detailOpen;
    if (detailOpen) {
      if (preSheetFocusRef.current === null) {
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          active !== document.body &&
          active !== document.documentElement &&
          !active.closest(".mapDrawer, .mobileSheetPortal")
        ) {
          preSheetFocusRef.current = active;
        }
      }
      drawerCloseButtonRef.current?.focus({ preventScroll: true });
    } else if (wasOpen) {
      const target = preSheetFocusRef.current;
      // Full city navigation loses the old trigger, and its new toolbar can
      // mount after the drawer. Resolve the return target when closing.
      const targetId = target?.id || "mapSearchInput";
      let pendingTarget: MutationObserver | null = null;
      let frame: number | null = null;
      let popFrame: number | null = null;
      let listenerCeiling: number | null = null;
      let cancelled = false;
      const stopRestoration = () => {
        cancelled = true;
        pendingTarget?.disconnect();
        if (frame !== null) cancelAnimationFrame(frame);
        if (popFrame !== null) cancelAnimationFrame(popFrame);
        if (listenerCeiling !== null) window.clearTimeout(listenerCeiling);
        document.removeEventListener("focusin", respectFocusChoice);
        window.removeEventListener("popstate", restoreAfterHistory);
      };
      const returnTarget = () => target?.isConnected ? target : document.getElementById(targetId);
      const respectFocusChoice = () => {
        const active = document.activeElement;
        if (readStrictModalFocusTrap() || (
          active instanceof HTMLElement &&
          active !== document.body && active !== document.documentElement &&
          active !== returnTarget() && !detailDrawerRef.current?.contains(active)
        )) stopRestoration();
      };
      const restoreFocus = () => {
        respectFocusChoice();
        if (cancelled) return;
        const currentTarget = returnTarget();
        if (!currentTarget || currentTarget.closest("[inert]")) return;
        currentTarget.focus({ preventScroll: true });
        if (document.activeElement === currentTarget) pendingTarget?.disconnect();
      };
      const restoreAfterHistory = () => {
        if (popFrame !== null) cancelAnimationFrame(popFrame);
        popFrame = requestAnimationFrame(restoreFocus);
      };
      if (!mobileViewport) {
        pendingTarget = new MutationObserver(restoreFocus);
        pendingTarget.observe(document.body, {
          childList: true, subtree: true, attributes: true, attributeFilter: ["inert"],
        });
      }
      // A later focus choice owns the page, even while the toolbar is loading.
      document.addEventListener("focusin", respectFocusChoice);
      restoreFocus();
      preSheetFocusRef.current = null;
      if (!cancelled) {
        frame = requestAnimationFrame(restoreFocus);
        // Local close pops its selection checkpoint after the close commit.
        window.addEventListener("popstate", restoreAfterHistory, { once: true });
        listenerCeiling = window.setTimeout(() => {
          window.removeEventListener("popstate", restoreAfterHistory);
        }, 1_000);
      }
      return stopRestoration;
    }
  }, [detailOpen, detailDrawerMounted, mobileViewport]);

  // The drawer traps focus while open, whatever its detent. From 769px it is a side
  // panel, so MapToolbar exempts the bar and the map canvas beside it.
  useFocusTrap(
    !mobileViewport && detailOpen && detailDrawerMounted,
    detailDrawerRef,
    "map-surface",
    preSheetFocusRef,
  );

  // G3: Place story deep-link chip when `?band=` resolves. Takes priority over
  // curated onboarding so the two never fight.
  const showBandChip = shouldShowBandOnboardingChip({
    loaded,
    activeBandId,
    bandResolved: bandChipHasResolvedBand(activeBandId, activeBand),
    chipDismissed:
      dismissedBandIds.has(activeBandId) || readBandChipDismissed(activeBandId),
  });
  // §4.5: show the "Start with a story" onboarding overlay only on a clean first
  // paint — never while the band deep-link chip is showing (G3 priority), never
  // when this city has no curated crawls to offer, and never while the Tonight
  // lane (W1's PRIMARY what's-on spine) has live rows to show — the flagship
  // surface wins first paint over the story upsell so it's never occluded
  // (GateZ regression). Once the lane has no rows (quiet night / non-London),
  // onboarding is free to show as before.
  const { hasRows: tonightLaneHasRows, pending: tonightLanePending } =
    tonightLaneReadState(isLondon, whatsOnTonight.status, tonightPubListingCount(whatsOnTonight.rows));
  // W3: curated crawl waits until first-map orientation (band-colour tour) is
  // done — at most one orientation surface after consent.
  const mapOrientationPending = !hasSeenTour();
  const showOnboarding =
    locationAllowsOnboarding &&
    shouldShowCuratedOnboarding({
      loaded,
      onboardingDismissed,
      arrivedWithCrawlParams: explicitArrivalIntent,
      mode,
      builtIdsCount: builtIds.length,
      hasActiveCrawl: Boolean(activeCrawl),
      selectedVenueId,
      showBandChip,
      curatedCrawlCount: cityCuratedCrawls.length,
      tonightLaneHasRows,
      tonightLanePending,
      mapOrientationPending,
    });
  // Show the first four curated crawls as the onboarding picks.

  /* An empty planner says which filter emptied it, and hands back the way out. */
  function renderPlannerEmptyState() {
    if (!loaded || filteredPubVenueCount !== 0) return null;
    if (savedOnly && !hasSavedPub) {
      return (
        <section className="venueInspector" style={{ textAlign: "center" }}>
          <p className="description" style={{ marginTop: 0 }}>
            {SAVED_ONLY_EMPTY_NOTE}
          </p>
          <button type="button" className="addStopBtn" onClick={() => changeSavedOnly(false)}>
            Show all pubs
          </button>
        </section>
      );
    }
    return (
      <section className="venueInspector" style={{ textAlign: "center" }}>
        <p className="description" style={{ marginTop: 0 }}>
          No pubs match these filters. Try widening your price or clearing your story filters.
        </p>
        <button type="button" className="addStopBtn" onClick={() => setFilters(seedCrawlState("").filters)}>
          Clear filters
        </button>
      </section>
    );
  }

  const plannerPanel = planningOpen ? (
    <MapPlannerPanel
      open={planningOpen} areaPending={areaPending}
      mobileViewport={mobileViewport}
      isLondon={isLondon}
      activeCrawl={activeCrawl}
      selectedVenue={selectedVenue}
      selectedWalkStopId={selectedWalkStopId}
      experienceLens={experienceLens}
      filters={filters}
      phonePlanArea={phonePlanArea}
      mapDisplayName={mapDisplayName}
      onExit={exitPlanning}
      phone={{
        crawls: cityCuratedCrawls,
        onLoadCrawl: loadCuratedCrawl,
        cityId,
        venuesById,
        onGenerated: applyGeneratedMobilePlan,
      }}
      controls={{
        mode,
        onModeChange: setMode,
        filters,
        onFiltersChange: setViewFilters,
        filteredVenues: filteredPubVenues,
        pintCapMatches: pintCapMatched,
        builtCount: builtIds.length,
        onClearBuilt: clearBuilt,
        onLoadCrawl: loadCuratedCrawl,
        onNearbyCrawl: startNearbyCrawl,
        nearbyLoading,
        nearbyError,
        savedOnly,
        onSavedOnlyChange: changeSavedOnly,
        curatedCrawls: cityCuratedCrawls,
        cityDisplayName: city.displayName,
        cityId,
      }}
      panel={{
        mode,
        crawlStyle: filters.crawlStyle,
        altStyle,
        onAltStyleChange: (style) => { selectMapDrink(); setAltStyle(style); },
        route,
        drinkSelection: routeDrink, explicitBeer: explicitBeerForStops(searchParams, builtIds),
        heldDrinkSelection: experienceLensHeldDrink,
        drinkPrices: routeDrinkPrices,
        drinkPriceStatus: routeDrinkPriceStatus,
        filteredVenues: filteredPubVenues,
        builtIds,
        venueSignals,
        curatedCrawls: cityCuratedCrawls,
        routeMapped: routeMappedActive, walkingLegs,
        originDistanceKm: distanceFromUserKm,
        onMapRoute: mapCurrentRoute,
        onHideRoute: hideRoute,
        onClearWalk: clearBuilt,
        titleInSheet: Boolean(curatedWalk), zoneIndex, selectedWalkStopToken,
        onCheckLastTrain: checkLastTrainAtRouteEnd,
        onSelectVenue: selectRouteStop,
        onToggleStop: toggleBuiltStop,
        onReverseRoute: reverseRoute,
        journeyByToIndex,
        journeyLoading,
        journeyTotalMinutes,
        cityDisplayName: city.displayName,
        cityId,
        poisPath: city.poisPath,
        onRoundStarted: setActiveRoundStartedCode,
      }}
    >
      {renderPlannerEmptyState()}
    </MapPlannerPanel>
  ) : null;

  function venueActionCardProps(selectedVenue: Venue) {
    const phonePrice = mobileViewport && selectedVenueIsPub;
    const peekDropSignal = dropSignals.get(selectedVenue.id);
    const peekBundle = venueBundlePrices(selectedVenue, zoneIndex);
    // ONE builder for the three drop-lane inputs, shared with the sheet below,
    // so an unchecked figure is named and unbanded on both (decision 9).
    const peekDropLanes = dropLaneInputsFor(peekDropSignal);
    const planDoor = phoneVenuePlanDoor({
      venueId: selectedVenue.id, isPub: selectedVenueIsPub, mode, builtIds,
      canAcceptStop1: selectedVenueIsPub && isPublicRankablePub(selectedVenue),
    });
    const peekLane = venuePriceLane(
      selectedVenue,
      // The MERGED figure, so the cell prints the price the pin paints.
      venueSignals.get(selectedVenue.id)?.latestContributorPrice,
      venueSourcedPrice(selectedVenue),
      peekBundle,
      peekDropLanes.provisional,
      peekDropLanes.disputed,
    );
    const actionSummary = (
      <VenueActionSummary
        label={selectedVenueLabels.summaryLabel}
        compact={phonePrice}
        walkMinutes={venueActionCardWalk(userLocation, selectedVenue, readerPosition)}
        price={
          activeLensPrices !== null && !pairedPint ? (
            <VenueActionLensPrice venueId={selectedVenue.id} price={activeLensPrices.get(selectedVenue.id) ?? null} noun={activeLensNoun} status={drinkIndexStatus} compact={phonePrice} lane={mapDrinkLensCategory} communityRows={communityPrices.byVenueId.get(selectedVenue.id)} pintGbp={venuePriceLanePintGbp(peekLane)} />
          ) : searchView.pricedBeer && !pairedPint ? (
            <VenueActionFavoritePintPrice venue={selectedVenue} beer={searchView.pricedBeer} checking={selectedDetailStatus === "loading"} compact={phonePrice} />
          ) : (
            <VenuePeekPintPrice
              venueId={selectedVenue.id}
              isPub={selectedVenueIsPub}
              lane={peekLane}
              bundle={peekBundle}
              pintTrust={peekDropSignal?.pintTrust ?? null}
              detailLoading={selectedDetailStatus === "loading"}
              priceReadStatus={communityPrices.venuePriceStatus.get(selectedVenue.id) ?? "idle"}
              dropReadStatus={pintDrops.venueDropStatus.get(selectedVenue.id) ?? "idle"}
              compact={phonePrice}
            />
          )
        }
        planDoor={<VenuePeekPlanDoor door={planDoor} venueId={selectedVenue.id} venueName={selectedVenue.name} onAcceptStop1={acceptStop1} onToggleStop={toggleBuiltStop} />}
      />
    );
    // The favourite-pint view prices one beer, and the comparison prices the cheapest pint, so it stays hidden there.
    const cheaperNearby = pairedPint || experienceLens === "food" || (activeLensPrices === null && searchView.pricedBeer) ? null : <>
      <VenueCheaperNearby venue={selectedVenue} venues={canvasVenues} lensPrices={activeLensPrices} signals={venueSignals} zoneIndex={zoneIndex} onSelectVenue={selectVenue} />
      {experienceLens === "all" && selectedVenueIsPub && !coffeePilotLensOn ? <VenueCompareDrink onCompare={compareDrink}
        drink={compareDrinkFor(selectedVenue, { brand: namedBeer && { brandId: namedBeer.id, label: namedBeer.label }, laneLabel: activeDrinkPick.noun, namesBeers: isLondon && mapDrinkLensCategory === null })} /> : null}
    </>;
    return { actionSummary, phonePrice, cheaperNearby, detailStatus: selectedDetailStatus, retryDetail: retrySelectedVenueDetail, shareDrinkLensSearch: encodeDrinkLensSearch(filters, drinkMaxPence), shareNamedBeer: namedBeer !== null };
  }

  function renderVenuePanel() {
    if (basePubOpen && selectedBasePub) {
      return (
        <UnverifiedPubSheet
          pub={selectedBasePub} priceRequested={hasCategoryPriceIntent} onPlan={linkedPlan(linkedPlanPubId(selectedBasePub))}
          dropPrice={pintDrops.dropTrustOf(selectedBasePub.id)} dropReadStatus={pintDrops.venueDropStatus.get(selectedBasePub.id) ?? "idle"}
          communityPrices={communityPrices}
          experienceLens={experienceLens}
          drinkLensCategory={mapDrinkLensCategory}
        />
      );
    }
    if (!detailOpen) return null;
    if (!selectedVenue) {
      if (!selectedVenueId) return null;
      const pendingLabels = venueSheetLabels(null);
      return (
        <VenueSheetSkeleton
          loadingLabel={pendingLabels.loadingLabel}
          revealForm={null}
          revealStartedAt={null}
        />
      );
    }
    const showsAcceptedArrivalReceipt = acceptedArrivalSource !== null
      && selectedVenue.id === acceptanceQuery().selectedVenueId;
    const skeletonRevealRequest =
      venueRevealRequest?.venueId === selectedVenue.id &&
      !venueRevealRequest.interrupted
        ? venueRevealRequest
        : null;
    // The sheet's three drop-lane inputs, built by the same helper as the peek,
    // so an unchecked price prints "not checked" and no band on both.
    const sheetDropLanes = dropLaneInputsFor(dropSignals.get(selectedVenue.id));

    return (
      <>
        <VenueInspector
          venue={selectedVenue}
          sheetNotices={
            <>
              {showsAcceptedArrivalReceipt && (
                <p className="venueAcceptanceReceipt" role="status">Kept for tonight. Add it to your crawl when you are ready.</p>
              )}
              {selectedDetailStatus === "loading" && (
                <VenueSheetSkeleton
                  loadingLabel={selectedVenueLabels.loadingLabel}
                  revealForm={skeletonRevealRequest?.form ?? null}
                  revealStartedAt={skeletonRevealRequest?.startedAt ?? null}
                />
              )}
              <SavedVenueNote savedAt={savedVenueCopyAt} />
            </>
          }
          {...venueActionCardProps(selectedVenue)}
          // The UNMERGED drop signal on purpose: the sheet keeps the Pint Drop
          // price separate from community submissions. Each signal keeps
          // its own row rather than borrowing the other signal's price.
          // Only the pins/list - which can show one number - take the merged one.
          latestContributorPrice={dropSignals.get(selectedVenue.id)?.latestContributorPrice}
          latestPintDropAt={dropSignals.get(selectedVenue.id)?.latestContributorAt}
          // The venue's own minted confirmation, unmerged like the drop price
          // beside it: the standing reports what a drinker confirmed HERE.
          confirmedPrice={dropSignals.get(selectedVenue.id)?.confirmedPrice}
          provisionalPrice={sheetDropLanes.provisional}
          disputedPrice={sheetDropLanes.disputed}
          // Share copy prefers the MERGED map-authority figure (same seam as
          // pins), including an account price at a pub with only an estimate.
          shareLoggedPintGbp={venueSignals.get(selectedVenue.id)?.latestContributorPrice}
          shareLoggedAt={venueSignals.get(selectedVenue.id)?.latestContributorAt ?? null}
          onSelectVenue={selectVenue}
          acceptanceError={acceptanceError}
          initialTab={venueInitialTab}
          gettingHomeRequestId={gettingHomeRequestId}
          pintDrops={pintDrops}
          lensNoun={activeLensNoun}
          communityPrices={communityPrices}
          experienceLens={experienceLens}
          drinkLensCategory={pairedPint ? null : mapDrinkLensCategory} lensPrice={pairedPint ? null : activeLensPrices?.get(selectedVenue.id) ?? null} lensPriceStatus={drinkIndexStatus}
          onGrabDragStart={mobileViewport ? undefined : onVenueSheetDragStart}
          onGrabDragMove={mobileViewport ? undefined : onVenueSheetDragMove}
          onGrabDragEnd={mobileViewport ? undefined : onVenueSheetDragEnd}
          revealRequest={
            currentVenueRevealRequest?.venueId === selectedVenue.id
              ? currentVenueRevealRequest
              : null
          }
          onPriceIntentConsumed={clearLogIntent}
          onInterruptReveal={interruptVenueReveal}
          onComposerOpen={expandForComposer}
          cityLandmarks={cityLandmarks}
          cityStoryBands={cityStoryBands}
          cityCuratedCrawls={cityCuratedCrawls}
          cityId={cityId}
          userLocation={venueJourneyLocation}
          locationRequestStatus={locationRequestStatus}
          onRequestLocation={requestVenueLocation}
          onClearLocation={clearVenueLocation}
          zoneIndex={zoneIndex}
          onLogged={refreshVenueDrops}
          onOpenComposerForLog={openComposerForLog}
        />
      </>
    );
  }

  function renderSelectedPlacePanel() {
    if (selectedCoffeeCafe) return <CoffeePilotSheet cafe={selectedCoffeeCafe} onOpenPub={(id) => selectVenue(id, "overview", undefined, true)} />;
    if (selectedLondonRestaurant) {
      return <LondonRestaurantSheet restaurant={selectedLondonRestaurant} />;
    }
    if (selectedLondonFoodPlace) {
      return (
        <LondonFoodPlaceSheet
          place={selectedLondonFoodPlace}
          communityPrices={communityPrices}
          logRequested={hasReactiveLogIntent}
          onLogRequestConsumed={clearLogIntent}
        />
      );
    }
    return renderVenuePanel();
  }

  const venuePanel = renderSelectedPlacePanel();
  const storyPanel = renderStoryPanel();

  const mobileShellReady = mobileShellIsReady(mapLoadingActive, mobileShellState.overlay, mapRecoverySlow);
  const desktopLayersReaderKey = renderDesktopLayersReaderKey();
  const desktopLayersPriceFilter = renderDesktopLayersPriceFilter();
  const drinkFiltersActive = drinkFiltersActiveFor({
    favoritePint,
    drinkCategory: filters.drinkCategory,
    drinkBrand: filters.drinkBrand,
    drinkSubtype: filters.drinkSubtype,
    topShelfOnly: filters.topShelfOnly,
    requireCocktails: filters.requireCocktails,
  });

  const mobilePriceChoicesProps = {
    maxPrice: filters.maxPrice,
    legend: activePriceLegend,
    drinkLabel: activeLensLabel,
    matches: pintCapMatched,
    onMaxPriceChange: (maxPrice: number) => setFilters((current) => ({ ...current, maxPrice })),
  };

  function renderClearDrink() {
    return activeMapDrinkLane === DEFAULT_DRINK_LANE ? null : (
      <Button type="button" variant="secondary" onClick={() => changeDrinkLane(DEFAULT_DRINK_LANE)}>
        Clear {activeDrinkPick.label} filter
      </Button>
    );
  }

  function renderBudgetChip() {
    if (!budgetLane || activeBudgetPence === null) return null;
    return mobileViewport ? null : <PourBudgetFilterChip lane={budgetLane} maxPence={activeBudgetPence} readStatus={budgetReadStatus} onRetry={retryListedPrices} onClear={clearBudget} />;
  }
  function mobilePlanDoor(createHref?: string): PlanDoor {
    const builtStopCount = builtStopCountFor({ mode, routeMappedActive, builtCount: routeIncomplete ? builtIds.length : route.length });
    const planActive = routeMappedActive || activePlanRoute.length >= 2;
    const door = planDoorWords({ planActive, planStopCount: routeIncomplete && routeMappedActive ? builtIds.length : routeForMap.length, builtStopCount, fixedWalk: Boolean(walkForMap), activePlanHref, createHref });
    return { ...door, open: () => (door.href ? window.location.assign(door.href) : openPlanning()) };
  }
  function toggleMobileMapList() { setMapListOpen((open) => !open); changeMapOverlay("none"); }
  function renderMobileLayersPanel() {
    const door = mobilePlanDoor();
    return (
      <Tabs className="mobileLayersPanel" value={(!isLondon || baseLedChrome) && mobileLayersTab === "transit" ? "key" : mobileLayersTab} onValueChange={(value) => setMobileLayersTab(value as typeof mobileLayersTab)}>
        <TabsList
          className="mobileMapControlTabs"
          aria-label="Map control sections"
        >
          <TabsTrigger value="key">Key</TabsTrigger>
          <TabsTrigger value="layers">Layers</TabsTrigger>
          {experienceLens === "all" ? (
            <TabsTrigger value="prices">Prices</TabsTrigger>
          ) : null}
          <TabsTrigger value="events">Events</TabsTrigger>
          {isLondon && !baseLedChrome ? <TabsTrigger value="transit">Transit</TabsTrigger> : null}
        </TabsList>
        <TabsContent value="key" className="mobileLayersPanel">
          {renderClearDrink()}
          <MapKey legend={activePriceLegend} onTips={mapSurfaceTrail.home} />
          <MapCredits provider={basemapProvider} />
          <Button asChild variant="secondary"><Link prefetch={false} href="/u/you">Your profile</Link></Button>
        </TabsContent>
        <TabsContent value="layers" className="mobileLayersPanel">
          <div className="mobileLayerShortcuts">
            <Button className="mobilePlannerLaunch w-full uiButton--start" aria-label={door.label} onClick={door.open}>
              <MapPinned size={16} aria-hidden="true" />{door.text}
            </Button>
            <Button asChild variant="secondary"><Link prefetch={false} href="/nearby">Nearby list</Link></Button>
            {isLondon ? (
              <Button
                type="button"
                variant="secondary"
                className="w-full uiButton--start"
                aria-label="On tonight near you"
                onClick={() => changeMapOverlay("tonight")}
              >
                <CalendarClock size={16} aria-hidden="true" />
                On tonight
              </Button>
            ) : null}
            <Button
              type="button"
              variant="secondary"
              className="w-full uiButton--start"
              aria-label="List view of venues on the map"
              aria-pressed={mapListOpen}
              onClick={toggleMobileMapList}
            >
              <List size={16} aria-hidden="true" />
              {mapListOpen ? "Hide venue list" : "List view"}
            </Button>
            {/* Log a price without a pub picked yet: the map asks which pub.
                It left the floating create button for the map (1 Nov 2026). */}
            <MapPriceLogDoor />
            {/* Pub Pal left the one top bar so the place name beside the
                wordmark stays whole (finding 2.3). It keeps a named
                shortcut here, beside the map's other destinations. */}
            <Button
              asChild
              variant="secondary"
              className="w-full uiButton--start"
            >
              <Link prefetch={false} href="/pal">
                <PubPalMascot size={18} circular />
                Ask your Pub Pal
              </Link>
            </Button>
            {/* The phone's door to the Pint Compass. Near me rests on the map
                edge, which the Explore dock rule keeps to one control, so its
                sibling lives here among the map's other destinations. */}
            <Button
              asChild
              variant="secondary"
              className="w-full uiButton--start"
            >
              <Link<string> prefetch={false} href={PINT_COMPASS_HREF} aria-label={PINT_COMPASS_DOOR_NAME}>
                <Compass size={16} aria-hidden="true" />
                {PINT_COMPASS_LABEL}
              </Link>
            </Button>
          </div>
          {routeMappedActive ? <Button variant="secondary" onClick={hideRoute}>Hide active route</Button> : null}
          <div className="mobileLayersTheme">
            <div><strong>Map appearance</strong><small>Switching theme keeps this view and the open sheet.</small></div>
            <ThemeToggle />
          </div>
          <Button
            variant="secondary"
            className="w-full uiButton--start"
            disabled={!cameraReset}
            onClick={() => cameraReset?.run()}
          >
            <Navigation2 size={16} aria-hidden="true" />
            Reset view
          </Button>
          <MapLayersControl embedded poiHidden={poiHidden} onPoiHiddenChange={setPoiHidden} activeBandId={activeBandId} onBandChange={setActiveBandId} storyBands={cityStoryBands} cityId={cityId} />
        </TabsContent>
        {experienceLens === "all" ? (
          <TabsContent value="prices">
            <MobilePriceChoices {...mobilePriceChoicesProps}>
              <DrinkShapeChips filters={filters} onFiltersChange={setViewFilters} />
              {activeMapDrinkLane === DEFAULT_DRINK_LANE ? (
                <FavoritePintPicker value={favoritePint} onChange={changeFavoritePint} drinkBrand={filters.drinkBrand} onDrinkBrandChange={changeDrinkBrand} />
              ) : null}
            </MobilePriceChoices>
            {openFairPint && !outsideCuratedBounds ? (
              <Button type="button" variant="secondary" onClick={() => {
                mapSurfaceTrail.complete("layers"); changeMapOverlay("none");
                openFairPint();
              }}>
                Draw a route by price
              </Button>
            ) : null}
          </TabsContent>
        ) : null}
        <TabsContent value="events">
          <TonightLane
            rows={whatsOnTonight.rows}
            status={whatsOnTonight.status}
            onRetry={whatsOnTonight.retry}
            open
            variant="sheet"
            onOpenChange={() => undefined}
            near={userLocation}
            gardenCue={tonightLaneCue.gardenCue}
            initialKind={tonightLaneKind}
            onSelectVenue={selectVenue}
            overlayCount={tonightStatus === "ready" && !tonightDismissed ? tonightOpportunities.length : 0}
            overlayActive={tonightOverlayVisible}
            onToggleOverlay={() => setTonightOverlayVisible((visible) => !visible)}
            onDismissOverlay={dismissTonightOverlay}
          />
        </TabsContent>
        {isLondon && !baseLedChrome ? <TabsContent value="transit"><MobileTflPanel status={tflStatus} /></TabsContent> : null}
      </Tabs>
    );
  }

  function clearMobileFilters() {
    setDrinkMaxPence(null);
    setExperienceLens("all");
    experienceLensRestoreRef.current = null;
    setExperienceLensHeldDrink(null);
    changeFavoritePint(null);
    setPersonaLensId(null);
    setVenueKindVisibility(defaultVenueKindVisibility(cityId));
    setSavedOnly(false);
    setFilters((current) => resetMapRefinements(current, seedCrawlState("").filters));
  }

  function renderMobileFiltersPanel() {
    return (
      <MobileMapFilters
        {...mobilePriceChoicesProps}
        venueFeatures={{ filters, onChange: setViewFilters, resultCount: queryResultCount, lastOrdersFailed, venueDataFailed: venueIndexFailed }}
        onClearFilters={clearMobileFilters}
        refinementsActive={Object.values(filters).some((value) => value === true) || savedOnly || Boolean(filters.zone) || Boolean(favoritePint || filters.drinkBrand) || experienceLens !== "all" || hiddenVenueKindCount(venueKindVisibility, experienceLens) > 0}
        drinkControl={experienceLens === "food" ? null : <div className="mobileFilterDrink"><span>Drink</span><Button type="button" variant="secondary" onClick={() => changeMapOverlay("drink")}>{activeDrinkPick.label}</Button></div>}
        lead={isLondon ? <MobileMapTonightLens rowCount={tonightPubListingCount(whatsOnTonight.rows)} nearReader={userLocation != null} onOpen={() => changeMapOverlay("tonight")} /> : null}
      >
        <MapLensChips lensDrink={experienceLens === "all" && !ukPlaceArrival ? activeMapDrinkLane : null} priceBand={ukPlaceArrival ? null : priceBanded.choice} />
        <MapExperienceLensControl lens={experienceLens} allSelected={!drinkFiltersActive} summary={experienceSummary} onChange={changeExperienceLens} />
        <TonightArcChips visibility={venueKindVisibility} restaurantLayerAvailable={londonRestaurantRead.layerAvailable} experienceLens={experienceLens} variant="sheet" onChange={setVenueKindVisibility} />
        <section className="toggles mobileMapSavedOnly">
          <label style={{ minHeight: "var(--control-height, 44px)" }}>
            <input type="checkbox" aria-label={SAVED_ONLY_ARIA_LABEL} checked={savedOnly} onChange={(event) => changeSavedOnly(event.target.checked)} />
            Saved only
          </label>
          {savedOnly && !hasSavedPub ? (
            <div className="mobileMapSavedOnlyEmpty" role="status">
              <p>{SAVED_ONLY_EMPTY_NOTE}</p>
              <Button type="button" variant="secondary" className="w-full" onClick={() => changeSavedOnly(false)}>Show all pubs</Button>
            </div>
          ) : null}
        </section>
        {experienceLens === "all" ? (
          <>
            {isLondon ? <ZonePicker variant="inline" zone={filters.zone} onZoneChange={(zone) => setFilters((current) => ({ ...current, zone }))} index={zoneIndex} /> : null}
            {activeMapDrinkLane === DEFAULT_DRINK_LANE ? (
              <FavoritePintPicker value={favoritePint} onChange={changeFavoritePint} drinkBrand={filters.drinkBrand} onDrinkBrandChange={changeDrinkBrand} />
            ) : null}
            <PersonaLensPicker personaId={personaLensId} onSelect={selectPersona} tonightCategory={personaTonightCategory} />
          </>
        ) : null}
      </MobileMapFilters>
    );
  }

  function renderAreaSheet() { return (
      <AreaSheet
        cityId={cityId}
        area={searchAreaTarget ? (searchAreaTarget.kind === "area" ? searchAreaTarget.area : null) : centreArea}
        placeFocus={searchAreaTarget?.kind === "place" ? searchAreaTarget : null}
        venues={pubVenues} zoneIndex={zoneIndex}
        lensPrices={drinkLensPrices}
        drinkCategory={mapDrinkLensCategory}
        lensStatus={coffeePilotLensOn ? coffeePilotLensStatus(coffeePilot.status) : drinkIndexStatus}
        cafes={coffeePilotLensOn ? coffeePilot.listRows : null}
        distanceFrom={areaSheetDistanceFrom}
        onSelectVenue={selectVenue}
        onFlyToArea={flyToArea}
        /* The map's one Near me path. On success it opens the near-me
           sheet over this one; on failure nearbyError lands in the
           sheet, because the alert under the chip is behind it. */
        onUseMyLocation={showNearbyMap}
        locationBusy={nearbyLoading}
        locationNote={nearbyError}
        baseLed={baseLedChrome}
        onClose={() => changeMapOverlay("none")} leaveMap={leaveMap} onChooseArea={openChooseArea}
      />
  ); }

  /* What sits over the settled map: the first-visit arrival card, the desktop
     choose-area dialog, and the curated onboarding overlay. */
  function renderMapStageFooter() {
    return (
      <>
      {supportsFairPint(cityId) ? <FairPintMapBridge position={readerPosition} venueDataReady={venueDataReady && !venueIndexFailed} standDown={mapSoftRetryActive || outsideCuratedBounds} bounds={mapBounds ?? boundsForOpeningView(initialMapView)} center={mapViewport.center} onRoute={(area, ids, rows) => { mergeSlimVenues(rows); loadPlan(ids, () => { activateGeneratedPlan(area, ids); setActiveCrawl(null); }); }} onCommit={(maxPrice) => setFilters((held) => ({ ...held, maxPrice }))} /> : null}
      {showMapWelcome && !detailOpen && !planningOpen && !explorePin && mapOverlay === "none" ? (
        <MapArrivalCard onUseLocation={() => runNearMe("arrival")} onChooseArea={() => openChooseArea(null, true)} />
      ) : null}
      <ChooseAreaDesktopDialog
        open={!mobileViewport && (mapOverlay === "choose-area" || mapOverlay === "area")}
        area={mapOverlay === "area"}
        opening={chooseAreaOpening}
        onClose={() => changeMapOverlay("none")}
      >
        {mapOverlay === "area" ? renderAreaSheet() : chooseAreaSheet}
      </ChooseAreaDesktopDialog>

      {/* §4.5 onboarding overlay: a dismissible "Start with a story" card that
          offers curated crawls on a clean first paint. It's the mobile
          onboarding (control rail is hidden on small screens) and never blocks
          the map — the backdrop and the link both close it. */}
      {!mobileViewport && !showMapArrivalCard && showOnboarding ? (
        <MapOnboardingOverlay
          crawls={cityCuratedCrawls}
          onLoadCrawl={loadCuratedCrawl}
          onDismiss={dismissOnboarding}
        />
      ) : null}
      </>
    );
  }

  function renderMobileShellSection() {
    return (
      <>
      {mobileShellReady && mobileViewport ? (
      <MobileMapShell
        {...phoneCompare.shell} compare={showBandChip || showMapArrivalCard ? null : phoneCompare.shell.compare} cityId={cityId} cityLabel={mapChipLabel}
        limitedCoverage={Boolean(ukPlaceArrival)}
        overlay={mobileShellState.overlay}
        onOverlayChange={changeMapOverlay}
        backLabel={mapSurfaceTrail.backLabel}
        onBack={mapSurfaceTrail.back}
        onHome={mapSurfaceTrail.home}
        activeQuery={trimmedMapQuery}
        onClearQuery={clearMapQuery}
        onNearMe={showNearbyMap}
        nearMeStatus={nearbyLoading ? "requesting" : nearbyMapResultForView ? "ready" : nearbyError ? "error" : "idle"}
        nearMeError={nearbyError}
        onDismissNearMeError={() => setNearbyError(null)}
        nearbyCount={nearMeCount}
        drinkFiltersActive={drinkFiltersActive}
        drinkLaneLabel={activeDrinkPick.label} listOpen={mapListOpen} onList={toggleMobileMapList}
        drinkChip={activeMapDrinkChip(filters)} pintsActive={isPintsChipPressed(filters)}
        experienceFilterLabel={
          experienceLens === "no-alcohol"
            ? "no-alcohol view"
            : experienceLens === "food"
              ? "food view"
              : undefined
        }
        zoneActive={
          experienceLens === "all" &&
          filters.zone !== "" &&
          filters.zone !== "all"
        }
        openNowActive={filters.openNow}
        lastOrdersActive={filters.lastOrders === true}
        beerGardenActive={filters.requireBeerGarden}
        outdoorSeatingActive={filters.requireOutdoorSeating} hiddenKinds={hiddenVenueKindCount(venueKindVisibility, experienceLens)}
        savedOnlyActive={savedOnly}
        priceCap={experienceLens === "all" && mapDrinkLensCategory === null && hasPintPriceCap(filters.maxPrice) ? filters.maxPrice : null}
        pin={explorePin && {
          ...explorePin,
          onPlan: explorePin.id && explorePin.isPub && !buildingCrawl
            ? () => acceptStop1(explorePin.id) : linkedPlan(explorePin.linkedId),
        }}
        onDismissPin={() => setExplorePin(undefined)}
        mapNotice={renderMapSurfaceToast()}
        rouletteControl={pinsRevealed && experienceLens === "all" && !spoonsValueLane && !favoriteBeer && liveMap && activeMapDrinkLane === "beer"
          ? <PintRoulette map={liveMap} venues={canvasVenues} onOpen={selectVenue} /> : null}
        onOpenControls={(tab) => {
          setMobileLayersTab(tab);
          if (mobileShellState.overlay !== "layers") changeMapOverlay("layers");
        }}
        searchProps={{
          ...sharedMapSearchProps,
          id: "mobileMapSearchInput",
          mode: "overlay",
          placeholder: mapSearchPlaceholder,
          onClose: () => changeMapOverlay("none"),
        }}
        filtersContent={renderMobileFiltersPanel()}
        drinkContent={
          <PhoneDrinkSheet clear={renderClearDrink()} namesBeers={isLondon} filters={filters} onBrand={(brand) => { changeExperienceLens("all"); changeDrinkBrand(brand, { clearRefinements: true }); }}
            spoons={{ on: spoonsValueOn, state: spoonsValueLens, onChange: changeSpoonsValue }} picker={{
              lane: activeDrinkPick.pick, status: drinkIndexStatus, coverage: experienceLens === "all" ? drinkCoverage : undefined,
              twentyBuys: experienceLens === "all", activeMapChip: activeMapDrinkChip(filters), onMapChipChange: changeDrinkChip,
              onChange: (lane) => {
                if (experienceLens !== "all") changeExperienceLens("all");
                changeDrinkLane(lane);
              },
            }} />
        }
        tflContent={<MobileTflPanel status={tflStatus} />}
        tonightContent={
          <TonightLane
            rows={whatsOnTonight.rows}
            status={whatsOnTonight.status}
            onRetry={whatsOnTonight.retry}
            open
            variant="sheet"
            onOpenChange={() => undefined}
            near={userLocation}
            gardenCue={tonightLaneCue.gardenCue}
            initialKind={tonightLaneKind}
            onSelectVenue={selectVenue}
            overlayCount={tonightStatus === "ready" && !tonightDismissed ? tonightOpportunities.length : 0}
            overlayActive={tonightOverlayVisible}
            onToggleOverlay={() => setTonightOverlayVisible((visible) => !visible)}
            onDismissOverlay={dismissTonightOverlay}
          />
        }
        layersContent={renderMobileLayersPanel()}
        palContent={
          <div className="mobilePalSummon">
            <PubPalMascot size={64} circular />
            <h3>Your Pub Pal is ready</h3>
            <p>Ask for a pub pick from what we have on record, a bit of lore, or help planning tonight.</p>
            <Link prefetch={false} href="/pal">Open Pub Pal</Link>
            <small><ShieldCheck size={14} aria-hidden="true" /> It never changes a plan or posts a memory without confirmation.</small>
          </div>
        }
        momentContent={
          <LogIntentFallback
            candidates={logNearbyCandidates}
            categoryPriceIntent={hasCategoryPriceIntent}
            origin={logNearbyOrigin?.source ?? null}
            locating={logPickerLocating}
            loading={!loaded}
            filteredPubVenueCount={filteredPubVenueCount}
            onPickVenue={pickLogNearbyVenue}
            onPrefetchVenue={prefetchVenueDetail}
            onFocusSearch={() => {
              setLogIntentFallbackVisible(false);
              changeMapOverlay("search");
              requestAnimationFrame(focusMapSearch);
            }}
            onResetFilters={resetLogIntentFilters}
            onLocation={receiveLogPickerLocation}
          />
        }
        nearMeContent={
          mapOverlay === "near-me" ? (
            <>
              <NearMeSavedDrink
                cityId={cityId}
                drinkLane={activeMapDrinkLane}
                noAlcoholView={experienceLens === "no-alcohol"}
                onShow={(saved) => {
                  if (saved.kind === "zero-proof") changeExperienceLens("no-alcohol");
                  else {
                    if (experienceLens !== "all") changeExperienceLens("all");
                    changeDrinkLane(saved.category);
                  }
                }}
              />
              <MapNearMe
                cityId={cityId}
                filters={nearMeFilters} onListed={setNearMeListed} onClearFilters={clearMobileFilters} livePubs={canvasVenues} signals={venueSignals} zoneIndex={zoneIndex} lensPrices={activeLensPrices} favoriteBeer={favoriteBeer} spoonsValue={Boolean(spoonsValueLane)}
                near={userLocation} locating={nearbyLoading} onLocate={updateNearMe} pubsLoadedWithin={pubsLoadedWithin}
                onSelectVenue={selectVenue}
                onRestoreBasePub={setUkBaseRestore}
              />
            </>
          ) : null
        }
        chooseAreaContent={chooseAreaSheet}
        chooseAreaOpening={chooseAreaOpening}
        sheetsEnabled={mobileViewport}
        areaContent={renderAreaSheet()}
      />
      ) : null}
      </>
    );
  }

  function renderMapVenueList() {
    return pinsRevealed || mapCanvasUnavailable || mapCanvasErrored || (mapRecoverySlow && mapListOpen) ? (
      <MapVenueList
        input={mapVenueListInput}
        ukBaseModel={ukBasePubListModel}
        restaurantModel={londonRestaurantListModel}
        ukBaseStatus={mapListBaseStatus}
        cityName={mapContextName} onSelectPriceArea={priceAreasApply ? flyToPriceArea : undefined}
        open={mapListOpen && (!mobileViewport || mapSurfaceId === "venue-list")}
        phone={mobileViewport} onOpenChange={setMapListOpen}
        detailOpen={detailOpen} map={liveMap} viewLanding={viewShardsLanding}
        loaded={ukNationalBrowse || (loaded && loadedCityId === cityId && visibleVenueState?.cityId === cityId)}
        venueDataFailed={venueIndexFailed}
        onRetryVenueData={reloadVenueIndex} onRetryPrices={onRetryPrices}
        mapUnavailable={mapCanvasErrored || mapCanvasUnavailable}
        onSelectVenue={selectVenue}
        onSelectUkBasePub={handleUkBasePubClick}
        onPrefetchVenue={prefetchVenueDetail}
        sortMode={mapListSortMode}
        onSortModeChange={setMapListSortMode} filterState={effectiveMapFilters} cityVenues={kindVisibleMapVenues}
        backLabel={mapListOpen && mapSurfaceId === "venue-list" ? mapSurfaceTrail.backLabel : null}
        onBack={mapSurfaceTrail.back}
        onHome={mapSurfaceTrail.home}
        homeTitle={`the ${mapDisplayName} map`} budgetControl={phoneCompare.listBudget} fromReader={userLocation !== null}
      />
    ) : null;
  }

  const desktopSplitListVisible = splitListShown(railViewport, mapCanvasErrored, mapCanvasUnavailable);

  function renderDesktopSplitList() {
    return (
      <DesktopMapSplitShell
        visible={desktopSplitListVisible}
        cityName={mapContextName} visibleVenues={mapVenueListVenues} filteredVenues={kindVisibleMapVenues}
        ukBaseModel={ukBasePubListModel} restaurantModel={londonRestaurantListModel} cafes={coffeeRowsInView ?? undefined} filteredCafes={coffeePilotLensOn ? coffeePilot.listRows : undefined} ukBaseStatus={mapListBaseStatus} onSelectPriceArea={priceAreasApply ? flyToPriceArea : undefined}
        venueSignals={venueSignals} lensPrices={activeLensPrices} lensNoun={activeLensNoun} lensStatus={listLensStatus} drinkList={namedBeer !== null || usesDrinkPriceList(activeMapDrinkLane, experienceLens, activeBudgetPence)} maxDrinkPence={activeBudgetPence}
        favoritePint={favoriteBeer?.id} zoneIndex={zoneIndex} viewportCenter={mapViewport.center} reader={userLocation}
        loaded={ukNationalBrowse || (venueDataReady && visibleVenueState?.cityId === cityId)}
        venueDataFailed={venueIndexFailed} onRetryVenueData={reloadVenueIndex} onRetryPrices={onRetryPrices} viewLanding={viewShardsLanding}
        detailOpen={detailOpen} filterState={effectiveMapFilters} map={liveMap} onOpeningFromListRow={mapSurfaceTrail.openingFromListRow}
        onSelectVenue={handleVenueClick} onSelectUkBasePub={handleUkBasePubClick} onPrefetchVenue={prefetchVenueDetail}
        tonight={renderDesktopTonightLane()}
      />
    );
  }

  function renderDesktopLayersReaderKey() {
    return mobileViewport ? undefined : <MapKey legend={activePriceLegend} />;
  }

  function renderDesktopLayersPriceFilter() {
    return buildDesktopLayersPriceFilter({
      mobileViewport, allLanes: experienceLens === "all", hasLensLabel: activeLensLabel !== null,
      priceCapFilter: activePriceLegend.priceCapFilter, filters, onFiltersChange: setViewFilters, matches: pintCapMatched,
    });
  }

  function renderSiteNav() {
    return !mobileViewport ? (
      <SiteNav
        active="map"
      />
    ) : null;
  }

  /* One toast at a time. A soft retry owns the surface outright, so the arrival and
     national-browse banners stand down with the selection note rather than stacking under it. */
  function renderMapSurfaceToast() {
    // The open sheet says itself that the read of its pub failed.
    const shownNotice = selectionNotice === "lookup-failed" && selectedVenueResolvable ? null : selectionNotice;
    return (
      pickMapSurfaceToast({
        selectionNotice: shownNotice !== null,
        selectionNoticePriority: arrivalSelectionNotice !== null,
        softRetry: mapSoftRetryActive,
        canvasUnavailable: mapCanvasUnavailable,
      }) === "soft-retry" ? null : shownNotice ? (
        <SelectionNotice notice={shownNotice} retiredName={retiredSelectionName}
          onDismiss={() => { setArrivalSelectionNotice(null); setSelectionNotice(null); }} />
      ) : closedStops ? <ClosedStopsNotice closed={closedStops} onDismiss={dismissClosedStops} /> : (pintDrops.cityDropStatus === "unavailable" || pintDrops.cityDropStatus === "retrying") ? <MapPintDropsUnavailable retrying={pintDrops.cityDropStatus === "retrying"} onRetry={pintDrops.retryCityDrops} /> : !mapAmbientBannersVisible({ canvasUnavailable: mapCanvasUnavailable }) ? null : hiddenOverview ? <UkNationalBrowseBanner key={hiddenOverview.kinds.join()} hidden={hiddenOverview} /> : ukPlaceArrival ? (
        <UkPlaceArrivalBanner arrival={ukPlaceArrival} />
      ) : ukNationalBrowse ? (
        <UkNationalBrowseBanner />
      ) : offer && liveMap && routeForMap.length < 2 && !detailOpen && !planningOpen && mapOverlay === "none" && !showMapArrivalCard ? (
        <MarkSpotPrompt map={liveMap} onMark={() => { dismiss(); openChooseArea(); }} onDismiss={dismiss} />
      ) : outsideCuratedBounds && ukBaseStatus === "zoom_required" ? (
        <UkNationalBrowseBanner />
      ) : null
    );
  }

  function renderMapSearchEmptyState() {
    // The text-query lane filters curated pubs. UK base browse pubs are a
    // separate zoom-gated layer and do not answer this query, so they may not
    // keep an empty filtered collection from naming its honest state.
    const visibleMapPinCount =
      visibleVenueState?.cityId === cityId
        ? visibleVenueState.curatedVenueIds.length
        : null;
    const mapSearchEmptyVisible =
      trimmedMapQuery.length > 0 &&
      loaded &&
      loadedCityId === cityId &&
      filteredPubVenueCount > 0 &&
      mapBounds !== null &&
      !mapLoadingActive &&
      !mapCanvasUnavailable &&
      mapOverlay !== "search" &&
      !showMapArrivalCard &&
      !mapSoftRetryActive &&
      !detailOpen &&
      !planningOpen &&
      !storyOpen &&
      !mapListOpen &&
      visibleMapPinCount === 0;

    return mapSearchEmptyVisible ? (
      <MapSearchEmptyState
        query={trimmedMapQuery}
        matchCount={filteredPubVenueCount}
        onShowMatches={() => {
          const match = filteredPubVenues[0];
          if (filteredPubVenueCount === 1 && match) {
            moveMapCameraTo({ center: [match.longitude, match.latitude], zoom: 14.5 });
          } else {
            setNearbyMapResult(null);
            setSearchRecoveryToken(nextCameraRequestToken());
          }
        }}
        onClear={clearMapQuery}
      />
    ) : null;
  }

  function renderCoffeePilotLoadFailed() {
    const visible =
      coffeePilotLensOn &&
      coffeePilot.status === "failed" &&
      trimmedMapQuery.length === 0 &&
      !mapLoadingActive &&
      !mapCanvasUnavailable &&
      !showMapArrivalCard &&
      mapOverlay !== "search" &&
      !mapSoftRetryActive &&
      !detailOpen &&
      !planningOpen &&
      !storyOpen &&
      !mapListOpen;
    return visible ? <CoffeePilotLoadFailed onRetry={coffeePilot.retry} /> : null;
  }

  /* The desktop chrome bar. The phone reaches all of this through its own sheets. */
  function renderDesktopToolbar() {
    return (
      !mobileViewport ? <MapToolbar
        budgetChip={renderBudgetChip()}
        restaurantLayerAvailable={londonRestaurantRead.layerAvailable}
        cityLabel={mapChipLabel}
        outsideCurated={outsideCuratedBounds || ukNationalBrowse}
        query={filters.query}
        onQueryChange={changeMapSearchQuery}
        searchProps={{
          ...sharedMapSearchProps,
          id: "mapSearchInput",
          mode: "toolbar",
          placeholder: mapSearchPlaceholder,
        }}
        favoritePint={favoritePint}
        onFavoritePintChange={changeFavoritePint}
        drinkFiltersActive={drinkFiltersActive}
        drinkCategory={filters.drinkCategory}
        drinkBrand={filters.drinkBrand}
        onDrinkBrandChange={changeDrinkBrand}
        onDrinkLaneChange={changeDrinkLane}
        drinkLaneStatus={drinkIndexStatus}
        drinkCoverage={experienceLens === "all" ? drinkCoverage : undefined}
        spoonsValueOn={spoonsValueOn}
        spoonsValueLens={spoonsValueLens}
        onSpoonsValueChange={changeSpoonsValue}
        personaId={personaLensId}
        onPersonaSelect={selectPersona}
        personaTonightCategory={personaTonightCategory}
        planningOpen={planningOpen}
        walkActive={Boolean(curatedWalk)}
        detailOpen={detailOpen}
        storyOpen={storyDrawerOpen}
        desktopLaneActive={railViewport}
        drawerBesideMap={drawerSideLaneViewport}
        onTogglePlanning={togglePlanning}
        filters={filters}
        onFiltersChange={setViewFilters}
        // Not settled while Last orders reads its hours: an empty map then is
        // a wait, not "nothing matches".
        searchSettled={mapResultsSettled}
        filteredVenueCount={filteredVenueCount}
        lastOrdersFailed={lastOrdersFailed}
        searchableVenueCount={venues.length}
        searchPicked={Boolean(searchPickedVenueId)} ukBaseStatus={ukBaseStatus} savedOnly={savedOnly}
        zoneIndex={zoneIndex}
        cityId={cityId}
        onUseMyLocation={showNearbyMap}
        onOpenChooseArea={() => openChooseArea()}
        onOpenDestination={() => changeMapOverlay("area")}
        locationBusy={nearbyLoading}
        experienceLens={experienceLens}
        experienceSummary={experienceSummary}
        onExperienceLensChange={changeExperienceLens}
        venueKindVisibility={venueKindVisibility}
        venueKindsOnlyWhileHiding={baseLedChrome}
        onVenueKindVisibilityChange={setVenueKindVisibility}
        desktopDiscovery={railViewport ? <DesktopMapDiscoveryControls map={liveMap} venues={canvasVenues} drink={activeMapDrinkLane} onOpen={selectVenue} /> : null}
      /> : null
    );
  }

  /* Everything that floats over the desktop map: the right rail, the ambient banners,
     the concierge ask, the Tonight lane, the Drop picker fallback and the chips. */
  function renderDesktopMapOverlays() {
    return (
      <>
      {/* D3.1/D3.2 desktop right-rail: always-on Conditions + Area news at the
          map's top-right. Mounted only at >=1024 and only while the RIGHT venue
          drawer is closed — the drawer owns that edge, so the rail steps aside
          and the toolbar chip carries Conditions instead (mapDesktopRail.css).
          The area is the Night Area under the current view (search-area first,
          else nearest to centre); AreaNewsRail fail-soft hides when it has none. */}
      {railViewport && !detailOpen && !showMapArrivalCard ? (
        <MapDesktopRail area={searchAreaNewsArea ?? suggestedPlanArea?.slug ?? null} />
      ) : null}
      {/* City-wide ambient banners dock under the control bar and step off the
          map when the reader moves the camera. Local news follows the settled
          view (design judgement 2026-08-01,
          finding 2.15). They used to park in the exact centre of the
          viewport, over the pins the map exists to show. */}
      {ambientBannerLaneOpen ? (
        <CitySuggestBanner
          cityId={cityId} leaveMap={leaveMap}
          onLocationFound={(location) => {
            setNearbyError(null);
            invalidatePrivateCamera();
            setUserLocation(location);
            latchMapReaderLocationWatch();
          }}
        />
      ) : null}
      {!mobileViewport && !showMapArrivalCard && isLondon && mapAmbientBannersVisible({ canvasUnavailable: mapCanvasUnavailable }) ? (
        <CityStatusBanner
          cityId={cityId}
          viewedArea={mapBounds && settledMapBoundsCityId === cityId
            ? cityStatusArea
            : null}
          allowCitywideStatus={ambientBannerLaneOpen}
        />
      ) : null}
      {/* F3: concierge as map home — a first-class grounded ask affordance in
          the bottom map-home lane. Rendered before the Tonight lane so its
          sibling CSS lifts the lane above the collapsed pill (no collision). */}
      {!mobileViewport && !ukPlaceArrival && !showMapArrivalCard ? <MapConciergeAsk cityId={cityId} onSelectVenue={(id) => selectVenue(id)} /> : null}
      {!desktopSplitListVisible ? renderDesktopTonightLane() : null}
      {!mobileViewport && logIntentFallbackVisible ? (
        <LogIntentFallback
          candidates={logNearbyCandidates}
          categoryPriceIntent={hasCategoryPriceIntent}
          origin={logNearbyOrigin?.source ?? null}
          locating={logPickerLocating}
          loading={!loaded}
          filteredPubVenueCount={filteredPubVenueCount}
          onPickVenue={pickLogNearbyVenue}
          onPrefetchVenue={prefetchVenueDetail}
          onFocusSearch={() => {
            setLogIntentFallbackVisible(false);
            focusMapSearch();
          }}
          onResetFilters={resetLogIntentFilters}
          onLocation={receiveLogPickerLocation}
          onDismiss={clearLogIntent}
        />
      ) : null}
      {!mobileViewport ? <ActiveRoundChip refreshKey={activeRoundStartedCode} /> : null}
      {!routeIncomplete && showMappedRouteChip({ mobile: mobileViewport, mapped: routeMappedActive, mode, stopCount: route.length, crawl: activeCrawl, planningOpen }) ? (
        <MappedRouteChip
          stopCount={routeMappedActive ? routeForMap.length : route.length} walk={curatedWalk}
          totalKm={routeForMapLegs.totalKm}
          totalMinutes={routeForMapLegs.totalMinutes} walkRouteNote={walkRouteNote}
          onEdit={openPlanning}
          onCheckLastTrain={checkLastTrainAtRouteEnd}
          onHide={routeMappedActive ? hideRoute : undefined}
        />
      ) : null}
      {/* G3: Place story deep-link chip when `?band=` resolves. Distinct
          dismiss key from curated onboarding; suppresses that overlay while
          visible. */}
      {replaceRouteQuestion}
      {showBandChip && activeBand ? (
        <BandOnboardingChip
          band={activeBand}
          crawls={cityCuratedCrawls} activeCrawl={activeCrawl}
          onWalkStory={loadCuratedCrawl}
          onDismiss={dismissBandChip}
        />
      ) : null}
      {personaForCard ? (
        <PersonaLensCard
          persona={personaForCard}
          matchCount={
            personaHighlightsPubs(personaForCard) ? filteredPubVenueCount : undefined
          }
          onClose={() => selectPersona(null)}
        />
      ) : null}
      </>
    );
  }

  function renderDesktopTonightLane() {
    return (
      !mobileViewport && isLondon ? (
        <TonightLane
          rows={whatsOnTonight.rows}
          status={whatsOnTonight.status}
          onRetry={whatsOnTonight.retry}
          open={tonightLaneOpen || tonightLaneForcedOpen}
          onOpenChange={(next) => {
            setTonightLaneOpen(next);
            if (!next && tonightDeepLinkKind) setDismissedTonightSrc(srcParam);
          }}
          near={userLocation}
          gardenCue={tonightLaneCue.gardenCue}
          initialKind={tonightLaneKind}
          onSelectVenue={(id) => selectVenue(id)}
          overlayCount={
            tonightStatus === "ready" && !tonightDismissed
              ? tonightOpportunities.length
              : 0
          }
          overlayActive={tonightOverlayVisible}
          onToggleOverlay={() =>
            setTonightOverlayVisible((visible) => !visible)
          }
          onDismissOverlay={dismissTonightOverlay}
        />
      ) : null
    );
  }

  /* The phone's one bottom sheet: whichever of the venue detail or the planner owns the surface. */
  function renderPhoneSheet() {
    const storyOnlyOpen = storyOpen && !detailOpen && !planningOpen;
    return mobileViewport ? (
          <Sheet
            kind={
              detailOpen
                ? "venue"
                : planningOpen
                  ? "planner"
                  : storyOpen
                    ? "landmark"
                    : null
            }
            title={
              detailOpen
                ? basePubOpen
                  ? selectedBasePub?.name ?? "Pub detail"
                  : coffeeCafeOpen
                    ? selectedCoffeeCafe?.name ?? "Cafe"
                    : londonRestaurantOpen
                      ? selectedLondonRestaurant?.name ?? "Restaurant"
                      : londonFoodPlaceOpen
                        ? selectedLondonFoodPlace?.name ?? "Fast food"
                        : selectedVenue?.name ?? selectedVenueLabels.detailLabel
                : planningOpen
                  ? curatedPlannerTitle(activeCrawl)
                  : activeLandmark?.name ?? "Landmark"
            }
            initialSnap="half"
            requestedSnap={detailOpen ? sheetSnap : plannerSheetSnap}
            onClose={mapSurfaceTrail.home}
            onDismiss={
              mapSurfaceTrail.backLabel
                ? mapSurfaceTrail.back
                : mapSurfaceTrail.home
            }
            closeLabel={
              detailOpen
                ? selectedVenueLabels.closeLabel
                : storyOnlyOpen
                  ? "Close the story"
                  : undefined
            }
            backLabel={mapSurfaceTrail.backLabel}
            onBack={mapSurfaceTrail.back}
            onInterruptReveal={interruptVenueReveal}
            venueRevealSettleSequence={venueRevealSettleSequence}
            {...curatedWalkSheetProps(curatedWalk, planningOpen, selectedWalkStopToken)}
          >
            {detailOpen ? venuePanel : planningOpen ? plannerPanel : storyPanel}
        </Sheet>
    ) : null;
  }

  /* The landmark story's body, shared by the phone sheet and the desktop drawer. */
  function renderStoryPanel() {
    return activeLandmark ? (
      <LandmarkStoryBody
        landmark={activeLandmark}
        areaLine={storyAreaLine}
        nearby={storyPubsNearby}
        showChapterLink={mobileViewport}
        onOpenVenue={(venueId) => {
          // Not closeStory(): the story stays in the trail under the pub, so
          // Back is the story. The canvas retires it on screen on selection.
          handleVenueClick(venueId);
        }}
        onStartCrawl={(pubIds) => startCrawlFromPubs(activeLandmark.name, pubIds, closeStory)}
        onAskPubmaxxer={(venueId) => {
          closeStory();
          askPubmaxxerAtPub(venueId);
        }}
      />
    ) : null;
  }

  /* Left drawer: the landmark story, in the planner's frame. Desktop and tablet only. */
  function renderStoryDrawer() {
    return !mobileViewport && activeLandmark ? (
      <SpringDrawer
        open={storyDrawerOpen}
        side="left"
        snap="half"
        dragOffsetY={null}
        releaseVelocityY={0}
        fade
        className="mapDrawer left storyDrawer"
        aria-hidden={!storyDrawerOpen}
        role="dialog"
        aria-label={`${activeLandmark.name} story`}
      >
        <div className="mapDrawerHead storyDrawerHead">
          <LandmarkStoryHead landmark={activeLandmark} />
          <SurfaceNav
            backLabel={mapSurfaceTrail.backLabel}
            onBack={mapSurfaceTrail.back}
            homeLabel="Close the story"
            onHome={mapSurfaceTrail.home}
          />
        </div>
        <div className="storyDrawerBody">{storyPanel}</div>
      </SpringDrawer>
    ) : null;
  }

  /* Left drawer: the whole crawl planner, on demand. Desktop only - the phone gets the Sheet above. */
  function renderPlannerDrawer() {
    return !mobileViewport ? <SpringDrawer
          open={planningOpen}
          side="left"
          snap={plannerSheetSnap}
          dragOffsetY={plannerSheetDragY}
          releaseVelocityY={plannerSheetReleaseVelocity}
          keepMounted={mapSurfaceTrail.holdsSurface("planner")}
          fade
          className={
            "mapDrawer left" +
            (plannerSheetDragY !== null ? " sheet-dragging" : "")
          }
          aria-hidden={!planningOpen}
          aria-modal={planningOpen && plannerSheetSnap === "full" ? true : undefined}
          role={planningOpen && plannerSheetSnap === "full" ? "dialog" : undefined}
          aria-label={planningOpen && plannerSheetSnap === "full" ? "Crawl planner" : undefined}
        >
          <PlannerDrawerHeader
            title={curatedWalk ? activeCrawl?.name : undefined}
            kicker={curatedWalk?.kicker}
            navigation={{ backLabel: mapSurfaceTrail.backLabel, onBack: mapSurfaceTrail.back,
              homeLabel: homeActionLabel(`the ${mapDisplayName} map`), onHome: mapSurfaceTrail.home }}
            drag={{ onPointerDown: onPlannerSheetDragStart, onPointerMove: onPlannerSheetDragMove,
              onPointerUp: onPlannerSheetDragEnd, onPointerCancel: onPlannerSheetDragEnd }}
          />
        {plannerPanel}
    </SpringDrawer> : null;
  }

  /* Right drawer: the selected pub's detail, opened only on an explicit pick. Desktop only. */
  function renderVenueDrawer() {
    return !mobileViewport ? <SpringDrawer
          ref={attachDetailDrawer}
          open={detailOpen}
          side="right"
          snap={sheetSnap}
          dragOffsetY={sheetDragY}
          releaseVelocityY={sheetReleaseVelocity}
          entranceOvershoot={detailOpen && venueEntranceOvershoot}
          onScroll={interruptVenueReveal}
          fade
          className={
            "mapDrawer right" +
            (sheetDragY !== null ? " sheet-dragging" : "")
          }
          aria-hidden={!detailOpen}
          // Not modal as a side panel: from 769px the toolbar, the map canvas
          // and the route chip beside it are exempt surfaces of its focus trap.
          aria-modal={detailOpen && !drawerSideLaneViewport ? true : undefined}
          role={detailOpen ? "dialog" : undefined}
          // A base pub has no curated venue, so name it from its own OSM kind:
          // a pub's sheet is "Pub detail" whichever record opened it.
          aria-label={
            detailOpen
              ? venueSheetLabels(basePubOpen ? selectedBasePub : selectedVenue).detailLabel
              : undefined
          }
        >
          <div
            className="mapDrawerHead sheetDragHandle"
            onPointerDown={onVenueSheetDragStart}
            onPointerMove={onVenueSheetDragMove}
            onPointerUp={onVenueSheetDragEnd}
            onPointerCancel={onVenueSheetDragEnd}
          >
            {/* Finding 2.16: this close used to be a bordered box that drew a
                coral ring on hover, so the way out shouted louder than the pub's
                name. SurfaceNav is quiet, and it brings the Back the venue sheet
                never had. */}
            <SurfaceNav
              backLabel={mapSurfaceTrail.backLabel}
              rootListBackLabel={splitListShown(railViewport, mapCanvasErrored, mapCanvasUnavailable) ? "Back to pubs in this view" : undefined}
              onBack={mapSurfaceTrail.back}
              homeLabel={
                mapSurfaceTrail.backLabel
                  ? homeActionLabel(`the ${mapDisplayName} map`)
                  : selectedVenueLabels.closeLabel
              }
              onHome={mapSurfaceTrail.home}
              closeRef={drawerCloseButtonRef}
            />
          </div>
        {venuePanel}
    </SpringDrawer> : null;
  }

  return renderApplication();
  function renderApplication() {
    return (
      <LiveMapFrame model={model} app={{
        selectedBasePub: basePubOpen ? selectedBasePub : null,
        className: mapShellClassName({
          planningOpen, detailOpen, storyOpen: storyDrawerOpen, sheetSnap, plannerSheetSnap,
          routeMappedActive, mobileViewport, showOnboarding,
        }),
        walkOpen: Boolean(curatedWalk && planningOpen),
        navigation: renderSiteNav(),
        list: renderDesktopSplitList(),
        notice: mobileViewport ? null : nearMeNotice ?? renderMapSurfaceToast(),
        controls: {
          route: routeForMap,
          walkRouting: mapRouting,
          walk: walkForMap,
          walkPanelOpen: Boolean(curatedWalk && planningOpen),
          selectedRouteStopId: selectedWalkStopId,
          routeRequestToken,
          routePending,
          nearbyPubsPending: pendingNearMeRequest?.kind === "map" && pendingNearMeRequest.mode !== "arrival",
          crewPals: routeIsActivePlan ? crewPals : undefined,
          palNextStop,
          onVenueClick: handleVenueClick,
          onUkBasePubClick: handleUkBasePubClick,
          onUkBaseRestoreFailed: handleUkBaseRestoreFailed,
          onRouteStopClick: selectRouteStop,
          onVenuePrefetch: prefetchVenueDetail,
          whatsOnByVenue: whatsOnTonight.summary,
          onLandmarkSelect: handleLandmarkSelect,
          searchFitToken,
          searchRecoveryToken,
          queryVenues: searchView.frameVenues,
          searchMatchIds: searchView.matchIds,
          tonightOpportunities,
          tonightOverlayVisible: isLondon && tonightOverlayVisible && !tonightDismissed,
          onTonightOpportunityClick: handleTonightOpportunityClick,
          londonRestaurants: drawnLondonRestaurants,
          layersReaderKey: desktopLayersReaderKey,
          layersReaderPriceFilter: desktopLayersPriceFilter,
          onListOpenChange: railViewport ? focusMapSplitList : setMapListOpen,
          listCount: mapVenueListVenues.length + ukBasePubListModel.total + londonRestaurantListModel.total,
          onUserCameraMove: dismissAmbientBanners,
        },
        mapLayers: <MapLiveOverlays map={liveMap} onCrewFocus={(camera) => moveMapCameraTo(camera, false)} sunChaserOn={sunChaserOn} venues={filteredPubVenues} drink={experienceLens === "all" ? activeMapDrinkLane : null} />,
        overlays: <>
          {renderMapSearchEmptyState()}
          {renderCoffeePilotLoadFailed()}
          {renderDesktopToolbar()}
          {renderDesktopMapOverlays()}

          {/* A11Y #1 — keyboard/SR "List view": the DOM parallel to the canvas
              pins. Present on both viewports; selection drives the same
              selectVenue the pin tap does. Hidden by CSS while a sheet owns the
              map. */}
          {renderMapVenueList()}

          {renderMobileShellSection()}

          {renderMapStageFooter()}
        </>,
        panels: <>
          {renderPhoneSheet()}
          <PriceEditorScope open={detailOpen} venueId={selectedVenueId} category={mapDrinkLensCategory} />
          {renderPlannerDrawer()}
          {renderStoryDrawer()}
          {renderVenueDrawer()}
        </>,
      }} />
    );
  }
}
