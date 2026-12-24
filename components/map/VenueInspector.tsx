"use client";

import { Suspense, useCallback, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { ContributionGateDialog } from "@/components/identity/ContributionGateDialog";
import { type Venue } from "@/lib/venues";
import type { PintDropsState } from "@/components/map/usePintDrops";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import type { LastPintDecision } from "@/lib/tfl";
import type { Landmark } from "@/lib/landmarks";
import type { StoryBand } from "@/lib/storyBands";
import { type CuratedCrawl } from "@/lib/curatedCrawls";
import { type CityId, DEFAULT_CITY_ID } from "@/lib/cities";
import {
  DEFAULT_TAB,
  resolveVenueTab,
  tabsForVenue,
  type TabKey,
  type VenueTabRequest,
} from "@/lib/venueInspectorTabs";
import { isPubVenue } from "@/lib/venueKindFilters";
import { confirmPintPriceSeed } from "@/lib/pintDropSecondDrinker";
import type { JourneyPoint } from "@/lib/venueJourney";
import type { LocationRequestStatus } from "@/components/map/VenueGettingThere";
import type { CategoryPriceIndexStatus, MapExperienceLens, MapLensPrice } from "@/lib/mapExperienceLens";
import type { ConfirmedPriceInput } from "@/lib/priceTier";
import type { DisputedPriceInput, ProvisionalPriceInput } from "@/lib/venuePriceLane";
import type { DrinkCategory } from "@/lib/drinks";
import type { ZonePintIndex } from "@/lib/zones";
import {
  venueRevealRootClasses,
  type VenueRevealRequest,
} from "@/lib/venueReveal";
import { useVenueReveal, type VenueRevealState } from "@/components/map/useVenueReveal";
import { useVenueSheetOpened } from "@/components/map/useVenueSheetOpened";
import { lazyPanel, PARENT_SUSPENSE } from "@/components/map/lazyPanel";
import { prefetchLastRide } from "@/lib/lastRideClient";
import { consumePriceAlertReturnIntent } from "@/lib/priceAlertIntent";
import {
  hasPriceContributionIntent,
  hasNonBeerPriceLens,
  runPriceContributionRequest,
  runPriceContributionReturn,
} from "@/lib/priceContributionIntent";

import DetailLoadNotice from "./DetailLoadNotice";
import { venueSheetLabels } from "@/lib/venueSheetLabels";
import type { VenueDetailStatus } from "@/lib/pubMap";
import { useInspectorTabs } from "./inspector/useInspectorTabs";
import { usePresence } from "./inspector/usePresence";
import { useVenueShare } from "./inspector/useVenueShare";
import { venueShareLens } from "@/lib/venueShareLens";
import PubSaveReturn from "@/components/savedpubs/PubSaveReturn";
import VenueInspectorHeader from "./inspector/VenueInspectorHeader";
import { loadVenueOverview } from "./loadVenueSheet";
import { useRecoveredPriceFocus } from "./inspector/PriceEditorHandoff";
import VenuePhotosTab from "./inspector/VenuePhotosTab";
import VenueAskSection from "./inspector/VenueAskTab";
import VenueGettingHomeSection from "./inspector/VenueGettingHomeTab";
import VenueActionCard from "./inspector/VenueActionCard";
import { VenueHeroPriceSlotContext } from "./inspector/venueHeroPriceSlot";
import VenueCheaperNow from "./inspector/VenueCheaperNow";

import "./venueSheet.css";
import "./accessibilityFilters.css";

const VenueOverviewTab = lazyPanel(loadVenueOverview, "Couldn't load the details.", PARENT_SUSPENSE);
const VenueStoryTab = lazyPanel(
  () => import("./inspector/VenueStoryTab"),
  "Couldn't load the story.",
  <span role="status">Loading story…</span>,
);
const VenueMenuTab = lazyPanel(
  () => import("./inspector/VenueMenuTab"),
  "The menu did not open. Check your signal.",
);
const VenuePintsTab = lazyPanel(
  () => import("./inspector/VenuePintsTab"),
  "Prices did not open. Check your signal.",
);

// TabKey is imported by other modules from this file — keep it re-exported here.
export type { TabKey };

type VenueInspectorProps = {
  venue: Venue;
  /** Sheet notices that belong below the floating photo header. */
  sheetNotices?: ReactNode;
  /** Where the read of the pub's full record stands. */
  detailStatus?: VenueDetailStatus;
  retryDetail?: () => void;
  /**
   * The action card's first row: the price, the walk and the ONE coral door,
   * read by the map (components/map/inspector/VenueActionSummary.tsx). The
   * card owns every plan action, so the sheet takes no crawl props of its own.
   */
  actionSummary?: ReactNode;
  phonePrice?: boolean;
  /** The closest pub with a lower figure for the map's drink (VenueCheaperNearby). */
  cheaperNearby?: ReactNode;
  latestContributorPrice: number | null | undefined;
  /** Epoch ms of the latest Pint Drop, from the unmerged drop signal - see
   *  VenueOverviewTab, which hands it to the submit receipt. */
  latestPintDropAt?: number | null;
  /** The venue's live Pint Drop confirmation, as priceStandingFor takes it. */
  confirmedPrice?: ConfirmedPriceInput | null;
  /** A pint report that has NOT earned the map, for the price area. */
  provisionalPrice?: ProvisionalPriceInput | null;
  /** The figures this pub's drinkers DISAGREE about, for the price
   *  area alone. Two prices reach no band and no pin figure. */
  disputedPrice?: DisputedPriceInput | null;
  /**
   * Map-authority people-logged pint for share copy: the merged signal the
   * pins already paint (corroborated community candidate and/or contributor
   * drop). Never a sheet-only uncorroborated report.
   */
  shareLoggedPintGbp?: number | null;
  /** Epoch ms for shareLoggedPintGbp. */
  shareLoggedAt?: number | null;
  /** The map's drink lens keys from typed state (encodeDrinkLensSearch), for the share link. */
  shareDrinkLensSearch?: string;
  /** True when the map prices one named beer, so a share names that beer and keeps it in the link. */
  shareNamedBeer?: boolean;
  onSelectVenue?: (id: string) => void;
  /** Why the last "Make it Stop 1" could not hand the pub to Plan, or null. */
  acceptanceError?: string | null;
  /** A tab, or the "getting-home" fold on Overview. */
  initialTab?: VenueTabRequest;
  /** Counts requests to reopen the Getting home fold on Overview. */
  gettingHomeRequestId?: number;
  pintDrops: PintDropsState;
  /**
   * Community price layer - backs the fast "What's it tonight?" submission on
   * the Overview tab and the restamp every other surface reads.
   */
  communityPrices: CommunityPricesState;
  // The mobile bottom-sheet drag gesture (GH #17) lives in PubMap.tsx (the
  // owner of the .mapDrawer seam); this component only exposes the grab
  // handle as a pointer-event surface so the drag can start from the visible
  // grabber, not just the header bar above it. All three are no-ops on
  // desktop (PubMap gates the gesture to ≤640px before anything fires).
  onGrabDragStart?: (event: React.PointerEvent<HTMLElement>) => void;
  onGrabDragMove?: (event: React.PointerEvent<HTMLElement>) => void;
  onGrabDragEnd?: (event: React.PointerEvent<HTMLElement>) => void;
  onComposerOpen?: () => void;
  /** City landmark catalog for Lore "Around here". */
  cityLandmarks: Landmark[];
  /** City Place-story corridors. */
  cityStoryBands: StoryBand[];
  /** City curated crawls for Place-story deep links. */
  cityCuratedCrawls: CuratedCrawl[];
  /** Active map city — drives Last Pint / Last Tram provider. Defaults to London. */
  cityId?: CityId;
  userLocation: JourneyPoint | null;
  locationRequestStatus: LocationRequestStatus;
  onRequestLocation: () => void;
  onClearLocation: () => void;
  experienceLens?: MapExperienceLens;
  /** Selected-drink map lens (e.g. coffee). Never the no-alcohol experience. */
  drinkLensCategory?: DrinkCategory | null;
  /** The lens figure the sheet's price shows for this venue, or null. */
  lensPrice?: MapLensPrice | null;
  lensPriceStatus?: CategoryPriceIndexStatus;
  lensNoun?: string | null;
  /** Per-zone median pint index for the Overview area-price compare line. */
  zoneIndex?: ZonePintIndex | null;
  /** Refresh this venue's Pint Drops after a successful Log it. */
  onLogged?: (venueId: string) => void;
  /** The map's log-intent opener (`openComposerForLog` in PubMap), so the
   *  second drinker's door lands on the price step the way `?log=1` does. */
  onOpenComposerForLog?: () => void;
  revealRequest?: VenueRevealRequest | null;
  onInterruptReveal?: () => void;
  /** Retire map price intent on form entry or abandonment, keeping sign-in resumable. */
  onPriceIntentConsumed?: () => void;
};

// The phone's log button lives in the header. Its footer does not depend on
// which price form is open, so it can stay mounted as the details arrive.
function Overview({ actionCard, ...props }: ComponentProps<typeof VenueOverviewTab>) {
  if (!props.phonePrice) return <VenueOverviewTab {...props} actionCard={actionCard} />;
  return (
    <>
      {actionCard?.(props.onLogTonightPrice, false)}
      <Suspense fallback={props.tab === "overview" ? <div role="status" className="venueSheetSkeleton">Loading details…</div> : null}>
        <VenueOverviewTab {...props} />
      </Suspense>
    </>
  );
}

function useTabOpened(active: boolean) {
  const [opened, setOpened] = useState(active);
  if (active && !opened) setOpened(true);
  return opened;
}

function showHeroLog(phonePrice: boolean, pub: boolean, composerOpen: boolean): boolean {
  return phonePrice && pub && !composerOpen;
}

function showCardLog(phonePrice: boolean, tab: TabKey, priceEntryOpen: boolean): boolean {
  return !phonePrice && tab !== "pints" && tab !== "overview" && !priceEntryOpen;
}

function inspectorRevealPresentation(
  reveal: VenueRevealState | null,
  request: VenueRevealRequest | null,
  venueId: string,
) {
  const currentReveal =
    reveal && request && request.venueId === venueId &&
    request.sequence === reveal.sequence && !request.interrupted
      ? reveal
      : null;
  const revealRecord = currentReveal?.form === "full";
  return {
    revealVenueId: currentReveal?.active ? venueId : null,
    revealRecord,
    revealRecordLate: revealRecord && !currentReveal?.active,
    priceRevealMotionClass: currentReveal?.priceMotionClass ?? "",
    // Keep the completed record class when the inspector mounts late.
    currentRevealRootClasses: currentReveal
      ? venueRevealRootClasses({ active: true, form: currentReveal.form, interrupted: false })
      : "",
  };
}

/** One notice for a failed read. The Menu tab prints its own, in place of the drinks. */
function FailedDetailNotice({ venue, tab, detailStatus, retryDetail }: Pick<VenueInspectorProps, "venue" | "detailStatus" | "retryDetail"> & { tab: TabKey }) {
  if (detailStatus !== "unavailable" || !retryDetail || tab === "menu") return null;
  return <DetailLoadNotice label={venueSheetLabels(venue).unavailableLabel} onRetry={retryDetail} />;
}

export default function VenueInspector({
  venue,
  sheetNotices,
  detailStatus,
  retryDetail,
  actionSummary,
  phonePrice = false,
  cheaperNearby,
  latestContributorPrice,
  latestPintDropAt,
  confirmedPrice,
  provisionalPrice,
  disputedPrice,
  shareLoggedPintGbp = null,
  shareLoggedAt = null,
  shareDrinkLensSearch = "",
  shareNamedBeer = false,
  onSelectVenue,
  acceptanceError = null,
  initialTab = DEFAULT_TAB,
  gettingHomeRequestId = 0,
  pintDrops,
  communityPrices,
  onGrabDragStart,
  onGrabDragMove,
  onGrabDragEnd,
  onComposerOpen,
  cityLandmarks,
  cityStoryBands,
  cityCuratedCrawls,
  cityId = DEFAULT_CITY_ID,
  userLocation,
  locationRequestStatus,
  onRequestLocation,
  onClearLocation,
  experienceLens = "all",
  drinkLensCategory = null,
  lensPrice = null,
  lensPriceStatus = "ready",
  lensNoun = null,
  zoneIndex = null,
  onLogged,
  onOpenComposerForLog,
  revealRequest = null,
  onInterruptReveal,
  onPriceIntentConsumed,
}: VenueInspectorProps) {
  const revealInterrupted =
    revealRequest?.venueId === venue.id && revealRequest.interrupted;
  const {
    reveal,
    beginReveal,
    updateRevealPriceMotion,
    interruptReveal,
    revealRootRef,
    revealStyle,
  } = useVenueReveal(revealInterrupted);
  const [priceAlertReturn] = useState(() => {
    if (typeof window === "undefined") return null;
    const intent = consumePriceAlertReturnIntent(window.location.search, venue.id, cityId);
    return intent ? { venueId: venue.id, ...intent } : null;
  });
  const returnArea = priceAlertReturn?.venueId === venue.id ? priceAlertReturn.area : null;

  useEffect(() => {
    if (!priceAlertReturn || priceAlertReturn.venueId !== venue.id) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("sel") !== venue.id || params.get("priceAlert") !== "1") return;
    const query = priceAlertReturn.search ? `?${priceAlertReturn.search}` : "";
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${query}${window.location.hash}`,
    );
  }, [priceAlertReturn, venue.id]);

  // The curated half of the release funnel's third step. The base-layer sheet
  // answers the same question through the same hook.
  useVenueSheetOpened(venue.id, "curated", venue);

  useEffect(() => {
    if (!revealRequest || revealRequest.venueId !== venue.id) return;
    if (revealRequest.interrupted) {
      interruptReveal();
      return;
    }
    if (reveal?.sequence === revealRequest.sequence) return;
    beginReveal(
      revealRequest.venueId,
      revealRequest.rows,
      revealRequest.lane,
      {
        startedAt: revealRequest.startedAt,
        form: revealRequest.form,
        sequence: revealRequest.sequence,
      },
    );
  }, [beginReveal, interruptReveal, reveal, revealRequest, venue.id]);

  useEffect(() => {
    if (!revealRequest || revealRequest.venueId !== venue.id) return;
    updateRevealPriceMotion(
      revealRequest.venueId,
      revealRequest.rows,
      revealRequest.lane,
    );
  }, [revealRequest, updateRevealPriceMotion, venue.id]);

  const {
    revealVenueId,
    revealRecord,
    revealRecordLate,
    priceRevealMotionClass,
    currentRevealRootClasses,
  } = inspectorRevealPresentation(reveal, revealRequest, venue.id);
  const { dropsByVenueId, setComposerOpen, seedComposerPrice } = pintDrops;
  const { user, handle, loading: authLoading, configured: authConfigured } = useAuth();
  const [priceSignInVenueId, setPriceSignInVenueId] = useState<string | null>(
    null,
  );
  const [priceOnboardingOpen, setPriceOnboardingOpen] = useState(false);
  const [priceFocusRequest, setPriceFocusRequest] = useRecoveredPriceFocus(venue.id, drinkLensCategory);
  const drops = useMemo(() => dropsByVenueId.get(venue.id) ?? [], [dropsByVenueId, venue.id]);
  const pubVenue = isPubVenue(venue);
  const TABS = useMemo(() => tabsForVenue(venue.kind), [venue.kind]);
  const safeInitialTab = resolveVenueTab(returnArea ? "pints" : initialTab, venue.kind);

  // E3′ — the header photo prefers a chain (scraped) photo but falls back to
  // the most recent community Pint Drop photo for this venue so a pub with no
  // scraped image still gets an honestly-labelled community shot instead of
  // the empty gradient.
  const communityPhotoUrl = useMemo(
    () =>
      drops.find((drop) => drop.venuePhotoUrl)?.venuePhotoUrl ??
      drops.find((drop) => drop.pintPhotoUrl)?.pintPhotoUrl ??
      null,
    [drops],
  );

  const { presenceState, markPresenceHere, leavePresenceHere, presenceGateDialog } = usePresence(venue);
  const { tab, selectTab, onTabKeyDown, tabRefs } = useInspectorTabs(
    safeInitialTab,
    venue.id,
    TABS,
    gettingHomeRequestId,
  );
  const menuOpened = useTabOpened(tab === "menu");
  const pintsOpened = useTabOpened(tab === "pints");
  const shareLens = useMemo(
    () => venueShareLens({ experienceLens, drinkLensCategory, namedBeer: shareNamedBeer, drinkLensSearch: shareDrinkLensSearch, lensPrice }),
    [experienceLens, drinkLensCategory, shareNamedBeer, shareDrinkLensSearch, lensPrice],
  );
  const { currentShareFeedback, shareVenue } = useVenueShare(venue, {
    priceGbp: shareLoggedPintGbp,
    atMs: shareLoggedAt,
  }, "", shareLens);

  function startPintDrop() {
    if (!pubVenue) return;
    selectTab("pints");
    setComposerOpen(true);
  }

  // The second drinker's door: the same composer, seeded with the figure the
  // Overview printed. Soft-gated by the composer itself, which keeps its
  // fields open signed out and puts the sign-in link where Log it would be.
  // The open goes through the map's own log-intent opener where there is one,
  // because that is the ONE caller of the price-step reveal
  // (lib/logIntentReveal.ts) and this door owes the reader the same field.
  function confirmProvisionalPrice(priceGbp: number) {
    if (!pubVenue) return;
    seedComposerPrice(confirmPintPriceSeed(priceGbp));
    selectTab("pints");
    if (onOpenComposerForLog) onOpenComposerForLog();
    else setComposerOpen(true);
  }

  const openPricePanel = useCallback(() => {
    if (phonePrice) onComposerOpen?.();
    selectTab("overview");
  }, [onComposerOpen, phonePrice, selectTab]);

  const openPriceForm = useCallback((): void => {
    openPricePanel();
    setPriceSignInVenueId(null);
    setPriceFocusRequest((current) => ({
      venueId: venue.id,
      count: current.venueId === venue.id ? current.count + 1 : 1,
    }));
  }, [openPricePanel, setPriceFocusRequest, venue.id]);

  function requestPriceEntry(): void {
    if (hasNonBeerPriceLens(window.location.href)) {
      if (authConfigured && user && !handle) {
        openPricePanel();
        setPriceSignInVenueId(null);
        setPriceOnboardingOpen(true);
        return;
      }
      runPriceContributionRequest({
        authConfigured, userPresent: Boolean(user), venueId: venue.id,
        currentUrl: window.location.href,
        actions: {
          replaceUrl: (url) => window.history.replaceState(window.history.state, "", url),
          showSignIn: () => {
            openPricePanel();
            setPriceSignInVenueId(venue.id);
          },
          openForm: openPriceForm,
        },
      });
      return;
    }
    selectTab("pints");
    if (onOpenComposerForLog) onOpenComposerForLog();
    else setComposerOpen(true);
  }

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (hasPriceContributionIntent(window.location.href) && !hasNonBeerPriceLens(window.location.href)) return;
      runPriceContributionReturn({
        authConfigured,
        authLoading,
        userPresent: Boolean(user),
        venueId: venue.id,
        requestedVenueId: priceSignInVenueId,
        currentUrl: window.location.href,
        actions: {
          replaceUrl: (url) => {
            window.history.replaceState(window.history.state, "", url);
          },
          showSignIn: () => {
            selectTab("overview");
            setPriceSignInVenueId(venue.id);
          },
          openForm: () => {
            openPriceForm();
            onPriceIntentConsumed?.();
          },
          abandon: () => {
            setPriceSignInVenueId(null);
            onPriceIntentConsumed?.();
          },
        },
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    authConfigured,
    authLoading,
    onPriceIntentConsumed,
    openPriceForm,
    priceSignInVenueId,
    selectTab,
    user,
    venue.id,
  ]);

  // Start transport work with the sheet, not several taps later when the Train
  // tab mounts. LastTrainCard shares this bounded request and still owns all
  // visible loading, success, and fallback states.
  useEffect(() => {
    prefetchLastRide(cityId, venue.latitude, venue.longitude);
  }, [cityId, venue.latitude, venue.longitude]);

  // The venue's live Last Pint decision, lifted up from LastTrainCard so the
  // Pints tab can stamp each drop with an honest transport-context badge (IDEAS
  // A5). HONESTY CONSTRAINT: this stays null until the user opens the
  // getting-home fold on the Overview and LastTrainCard publishes the
  // prefetched answer. So if they never open that fold, no badges render.
  // That's correct: a badge without a live decision behind it would be a guess.
  // LastTrainCard still owns the visible result; it only publishes that result
  // via the onDecision callback below. Reset on venue change (same adjust-state-during-
  // render pattern as tab/presence — never an effect) so a stale decision from
  // the previous pub can't leak onto this one's drops.
  const [lastTrainDecision, setLastTrainDecision] = useState<LastPintDecision | null>(null);
  const [heroPriceSlot, setHeroPriceSlot] = useState<HTMLElement | null>(null);
  const [decisionVenueId, setDecisionVenueId] = useState(venue.id);
  if (decisionVenueId !== venue.id) {
    setDecisionVenueId(venue.id);
    setLastTrainDecision(null);
  }

  const inspector = (
    <section
      ref={revealRootRef}
      className={`venueInspector ${currentRevealRootClasses}${revealRecord ? " venueRevealRecords" : ""}`.trim()}
      data-venue-id={venue.id}
      data-venue-tab={tab}
      data-compact-prices={phonePrice || undefined}
      data-reveal={revealVenueId ?? undefined}
      style={revealStyle}
    >
      <VenueInspectorHeader
        venue={venue}
        sheetNotices={<>
          {sheetNotices}
          <FailedDetailNotice venue={venue} tab={tab} detailStatus={detailStatus} retryDetail={retryDetail} />
        </>}
        priceFall={<VenueCheaperNow venueId={venue.id} drops={drops} />}
        communityPhotoUrl={communityPhotoUrl}
        TABS={TABS}
        tab={tab}
        selectTab={selectTab}
        onTabKeyDown={onTabKeyDown}
        tabRefs={tabRefs}
        onGrabDragStart={onGrabDragStart}
        onGrabDragMove={onGrabDragMove}
        onGrabDragEnd={onGrabDragEnd}
        onTabStripScroll={onInterruptReveal}
        priceSlotRef={setHeroPriceSlot}
        onLogPrice={showHeroLog(phonePrice, pubVenue, pintDrops.composerOpen) ? requestPriceEntry : undefined}
        shareVenue={shareVenue}
        revealBloom={Boolean(revealVenueId)}
        revealRecord={revealRecord}
        revealRecordLate={revealRecordLate}
      />

      {/* Overview — identity, latest price, "I'm here tonight". */}
      <Overview
        venue={venue}
        phonePrice={phonePrice}
        actionCard={(_onLog, priceEntryOpen) => tab === "pints" && pintDrops.composerOpen ? null : (
          <VenueHeroPriceSlotContext.Provider value={heroPriceSlot}>
            <VenueActionCard
              venue={venue}
              summary={actionSummary}
              onLogPrice={showCardLog(phonePrice, tab, priceEntryOpen) ? requestPriceEntry : undefined}
              currentShareFeedback={currentShareFeedback}
              acceptanceError={acceptanceError}
            />
          </VenueHeroPriceSlotContext.Provider>
        )}
        tab={tab}
        cityId={cityId}
        latestContributorPrice={latestContributorPrice}
        latestPintDropAt={latestPintDropAt}
        confirmedPrice={confirmedPrice}
        provisionalPrice={provisionalPrice}
        disputedPrice={disputedPrice}
        // Where this pub's own drop read got to, so the price area can tell a
        // pub nobody has logged from one we could not look at (F-8).
        dropReadStatus={pintDrops.venueDropStatus.get(venue.id) ?? "idle"}
        communityPrices={communityPrices}
        experienceLens={experienceLens}
        drinkLensCategory={drinkLensCategory}
        lensPriceShown={Boolean(lensPrice)}
        lensPriceStatus={lensPriceStatus}
        lensNoun={lensNoun}
        presenceState={presenceState}
        markPresenceHere={markPresenceHere}
        leavePresenceHere={leavePresenceHere}
        userLocation={userLocation}
        locationRequestStatus={locationRequestStatus}
        onRequestLocation={onRequestLocation}
        onClearLocation={onClearLocation}
        onLogTonightPrice={requestPriceEntry}
        onConfirmPrice={confirmProvisionalPrice}
        onOpenVisitReports={() => selectTab("story")}
        priceEntryAllowed={!authConfigured || Boolean(user && handle)}
        priceSignInRequested={priceSignInVenueId === venue.id}
        priceAuthLoading={authLoading}
        priceFocusRequest={
          priceFocusRequest.venueId === venue.id
            ? priceFocusRequest.count
            : 0
        }
        zoneIndex={zoneIndex}
        cheaperNearby={cheaperNearby}
        onComparePints={onComposerOpen}
        onLogged={onLogged}
        priceRevealMotionClass={priceRevealMotionClass}
        revealRecord={revealRecord}
        revealRecordLate={revealRecordLate}
        journeyFoldOpenKey={
          initialTab === "getting-home" ? `${venue.id}:${initialTab}:${gettingHomeRequestId}` : null
        }
        gettingHome={
          <VenueGettingHomeSection
            key={`${venue.id}:${initialTab}:${gettingHomeRequestId}`}
            venue={venue}
            cityId={cityId}
            openRequest={initialTab === "getting-home"}
            onSelectVenue={onSelectVenue}
            onDecision={setLastTrainDecision}
          />
        }
      />

      {/* Photos — the pub's community wall, at the foot of Overview. */}
      <VenuePhotosTab venue={venue} tab={tab} />

      {/* Pints — the primary tab: demo note, drops list, composer / log bar. */}
      {pubVenue && pintsOpened ? (
        <div
          role="tabpanel"
          id="venuePanel-pints"
          aria-labelledby="venueTab-pints"
          className="venueTabPanel"
          hidden={tab !== "pints"}
        >
          <VenuePintsTab
            key={`${venue.id}:${returnArea ?? ""}`}
            venue={venue}
            tab={tab}
            pintDrops={pintDrops}
            drops={drops}
            lastTrainDecision={lastTrainDecision}
            onComposerOpen={onComposerOpen}
            lens={drinkLensCategory ? { category: drinkLensCategory, noun: lensNoun, price: lensPrice, status: lensPriceStatus } : null}
            isLondon={cityId === "london"}
            returnArea={returnArea}
          />
        </div>
      ) : null}

      {menuOpened ? (
        <div
          role="tabpanel"
          id="venuePanel-menu"
          aria-labelledby="venueTab-menu"
          className="venueTabPanel"
          hidden={tab !== "menu"}
        >
          <VenueMenuTab
            venue={venue}
            tab={tab}
            pintDrops={drops}
            detailStatus={detailStatus}
            retryDetail={retryDetail}
            onAddDrink={pubVenue ? startPintDrop : undefined}
          />
        </div>
      ) : null}

      <div role="tabpanel" id="venuePanel-story" aria-labelledby="venueTab-story" className="venueTabPanel" hidden={tab !== "story"}>
        <VenueStoryTab
          venue={venue}
          tab={tab}
          drops={drops}
          cityId={cityId}
          cityLandmarks={cityLandmarks}
          cityStoryBands={cityStoryBands}
          cityCuratedCrawls={cityCuratedCrawls}
          revealRecord={revealRecord}
          revealRecordLate={revealRecordLate}
          ask={<VenueAskSection venue={venue} />}
        />
      </div>

      {presenceGateDialog}
      {priceOnboardingOpen ? (
        <ContributionGateDialog
          mode="onboarding_required"
          error={null}
          onClose={() => setPriceOnboardingOpen(false)}
        />
      ) : null}
    </section>
  );
  return <PubSaveReturn venueId={venue.id} kind={venue.kind} noticeInHeader>{inspector}</PubSaveReturn>;
}
