import type { Route } from "next";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { PlusCircle } from "lucide-react";

import PriceBadge from "@/components/PriceBadge";
import TrustPill from "@/components/ui/trust-pill";
import { overviewPriceDoor, trustChipStateFor, type OverviewPriceDoor } from "@/lib/pintTrust";
import { LOG_PRICE_DOOR_LABEL } from "@/lib/logPriceDoorLabel";
import {
  priceStandingFor,
  type ConfirmedPriceInput,
} from "@/lib/priceTier";
import { loggedPricesSentence, pintPriceSplitRange } from "@/lib/pintDropAgreement";
import { priceBand, priceBandAreaForVenue, type PriceBandArea } from "@/lib/priceBand";
import { Amenity } from "@/components/map/venueInspectorBits";
import type { AmenityStatus } from "@/lib/venueTruth";
import { amenityChipsFor } from "./amenityChipsFor";
import { venueAmenityStatus } from "@/lib/venues";
import {
  formatPrice,
  type Venue,
} from "@/lib/venues";
import type { PricedVenue } from "@/lib/priceUpdates";
import {
  accessibilityChipLabels,
  quietHoursLabel,
} from "@/lib/venueAccessibility";
import { isPubVenue, isPublicRankablePub } from "@/lib/venueKindFilters";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { pubPintRows } from "@/lib/pubPintRows";
import {
  PRICE_PENDING_LINE,
  venueBundlePrices,
  venuePriceLaneEstimate,
  venuePriceLane,
  venuePriceFallbackPending,
  venuePriceLaneIsDrinkerLog,
  venuePriceLaneReport,
  venuePriceLaneObservedGbp,
  venuePriceLaneUncheckedBy,
  type DisputedPriceInput,
  type ProvisionalPriceInput,
  type VenuePriceLane,
} from "@/lib/venuePriceLane";
import SaveToListControl from "@/components/savedpubs/SaveToListControl";
import SaveForNightButton from "@/components/wanted/SaveForNightButton";
import NextBadgeChips from "@/components/profile/NextBadgeChips";
import FirstDropNudge from "@/components/map/inspector/FirstDropNudge";
import {
  DROP_READ_UNAVAILABLE_LINE,
  firstDropNudgeMayClaimAbsence,
} from "@/lib/firstDropNudge";
import type { VenueDropReadStatus } from "@/components/map/usePintDrops";
import LoggedPriceNote from "@/components/map/LoggedPriceNote";
import VenueDrinkPrices, { VenueDrinkAbsence } from "@/components/map/VenueDrinkPrices";
import { PubHappyHour } from "@/components/offers/MapOfferIndex";
import { VenueDealPricesView } from "@/components/map/VenueDealPrices";
import { useDealPrices } from "@/components/map/useDealPrices";
import VenuePriceEntryPanel from "./VenuePriceEntryPanel";
import { canReplaceEstimate, freshestPintPrice, paintsMap, type CommunityPrice } from "@/lib/communityPrice";
import VenueSpoonsValueRow from "./VenueSpoonsValueRow";
import OverviewFold from "./OverviewFold";
import VenueListedDrinks from "@/components/map/VenueListedDrinks";
import VenueCorrectionDoor from "./VenueCorrectionDoor";
import VenueKitchenReport from "./VenueKitchenReport";
import { useAuth } from "@/components/auth/AuthProvider";
import { usePriceEvidenceMission } from "@/components/nearme/usePriceEvidenceMission";
import VenueRecordSummary from "./VenueRecordSummary";
import SharePintButton from "@/components/share/SharePintButton";
import { markPriceAnswerMoment } from "@/lib/priceAnswerMoment";
import { listedCheapPintShare } from "@/lib/venuePintShare";
import type { PriceEvidenceMission } from "@/lib/priceEvidenceMissions";
import VenueCommunitySignals from "@/components/map/VenueCommunitySignals";
import VenuePriceThen from "@/components/map/VenuePriceThen";
import MatesPricesLine from "@/components/map/MatesPricesLine";
import VenueAreaPriceCompare from "@/components/map/VenueAreaPriceCompare";
import VenuePintNeedle from "@/components/map/VenuePintNeedle";
import VenueWeatherRecommendations from "@/components/map/VenueWeatherRecommendations";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import VenueActionStrip from "@/components/map/VenueActionStrip";
import CityPlaceStrip from "@/components/map/CityPlaceStrip";
import VenuePlacesDetails from "@/components/map/VenuePlacesDetails";
import VenueSiteDetails from "@/components/map/VenueSiteDetails";
import VenueOsmDetails from "@/components/map/VenueOsmDetails";
import VenueBuzz from "@/components/map/VenueBuzz";
import VenueAwardBadge from "@/components/areanews/VenueAwardBadge";
import VenueHygiene from "@/components/map/VenueHygiene";
import VenueGettingThere, {
  type LocationRequestStatus,
} from "@/components/map/VenueGettingThere";
import VenueOccupancyRow from "@/components/map/VenueOccupancyRow";
import { canLogDiaryVisit } from "@/lib/diary";
import DiaryLogPanel from "@/components/diary/DiaryLogPanel";
import { lazyPanel } from "@/components/map/lazyPanel";
import { loadVisitReports } from "@/components/map/loadVenueSheet";
import PubWhatsOn from "@/components/operators/PubWhatsOn";
import VenueFromThePub from "@/components/operators/VenueFromThePub";
import PubRewards from "@/components/pubs/PubRewards";
import { isBusinessVenueKind, isPubVenueKind, venueKindNoun } from "@/lib/venueKindFilters";

import { cuisineTagsForVenue } from "@/lib/cuisineTags";
import type { CityId } from "@/lib/cities";
import type { JourneyPoint } from "@/lib/venueJourney";
import type { TabKey } from "@/lib/venueInspectorTabs";
import PresenceHere from "./PresenceHere";
import type { PresenceState } from "./usePresence";
import { useSheetPromptSlot } from "./useSheetPromptSlot";
import {
  NO_ALCOHOL_LENS_PRICE_NOUN,
  drinkLensPriceNoun,
  type CategoryPriceIndexStatus,
  type MapExperienceLens,
  type VenuePriceReadStatus,
} from "@/lib/mapExperienceLens";
import { drinkLaneNoun, venueDrinkPriceView } from "@/lib/drinkLanes";
import { type DrinkCategory } from "@/lib/drinks";
import { mapPaintedPint } from "@/lib/overviewDisplayablePint";
import { confirmPintActionName } from "@/lib/pintDropSecondDrinker";
import { readableVenueAddress } from "@/lib/venueDisplay";
import type { ZonePintIndex } from "@/lib/zones";
import SunChaserVenueLine from "@/components/map/sunChaser/SunChaserVenueLine";

const NearbyPints = lazyPanel(
  () => import("./NearbyPints"),
  "The pint comparison did not open. Check your signal.",
);

const VisitReportPanel = lazyPanel(
  loadVisitReports,
  "Visit notes did not open. Check your signal.",
);

/**
 * The ranked evidence mission for THIS pub, read where the Overview decides
 * whether its composer is open. A mission for another venue, a read that has
 * not answered, or a viewer who may not submit all read as no mission.
 */
function useOverviewMission(
  venueId: string,
  pub: boolean,
  priceEntryAllowed: boolean,
): {
  mission: PriceEvidenceMission | null;
  pending: boolean;
  dismiss: (mission: PriceEvidenceMission) => void;
  complete: (mission: PriceEvidenceMission) => void;
} {
  const { user, handle, identityResolved } = useAuth();
  const read = usePriceEvidenceMission({
    venueIds: [venueId],
    enabled: Boolean(pub && identityResolved && user && handle && priceEntryAllowed),
    surface: "map",
  });
  return {
    mission: read.mission?.venueId === venueId ? read.mission : null,
    pending: read.status === "loading",
    dismiss: read.dismiss,
    complete: read.complete,
  };
}

/**
 * Whether the prices-by-drink invite folds away. It is the ONE door only where
 * the price area below renders none: under a drink lens or the no-alcohol
 * view, where that area is hidden. With the area on screen for a pub, or the
 * composer open, a second "Log a beer price" would be the sprawl the door
 * policy removes (lib/pintTrust.ts, `overviewPriceDoor`).
 */
export function drinkInviteOwnedByPriceArea(
  showsPriceSummary: boolean,
  pub: boolean,
  composerOpen: boolean,
): boolean {
  return (showsPriceSummary && pub) || composerOpen;
}

/**
 * Whether the pub's own composer is on screen. A pure reading of four flags
 * the sheet already owns, so the door above the form and the form itself are
 * decided from one answer and can never both stand on one screen.
 *
 * `priceLogged` is the LATCH, and it is why a fourth flag exists: a mission
 * opens the composer, and a logged price now takes the mission away (L02), so
 * without it the composer would fold on the write and take the receipt the
 * drinker just earned off the screen with it. Once this pub's composer has
 * answered, it stays answered.
 */
export function overviewComposerOpen({
  focusRequest,
  signInRequested,
  missionPresent,
  priceLogged = false,
}: {
  focusRequest: number;
  signInRequested: boolean;
  missionPresent: boolean;
  priceLogged?: boolean;
}): boolean {
  return focusRequest > 0 || signInRequested || missionPresent || priceLogged;
}

function useOverviewPriceEntry({
  venueId,
  pub,
  priceEntryAllowed,
  priceSignInRequested,
  priceFocusRequest,
  onLogTonightPrice,
}: {
  venueId: string;
  pub: boolean;
  priceEntryAllowed: boolean;
  priceSignInRequested: boolean;
  priceFocusRequest: number;
  onLogTonightPrice: () => void;
}) {
  const mission = useOverviewMission(venueId, pub, priceEntryAllowed);
  // Keep the receipt open after its mission completes, but only for this pub.
  const [loggedVenueId, setLoggedVenueId] = useState<string | null>(null);
  const priceRequest = priceSignInRequested ? "sign-in" : priceFocusRequest ? String(priceFocusRequest) : null;
  const promptSlot = useSheetPromptSlot(venueId, onLogTonightPrice, priceRequest);
  const composerOpen = overviewComposerOpen({
    focusRequest: priceFocusRequest,
    signInRequested: priceSignInRequested,
    missionPresent: mission.mission !== null,
    priceLogged: loggedVenueId === venueId,
  });
  const priceEntryOpen = Boolean(
    pub && composerOpen && (priceEntryAllowed || priceSignInRequested) &&
    promptSlot.priceGateOpen(priceSignInRequested),
  );
  return { mission, promptSlot, priceEntryOpen, markPriceLogged: setLoggedVenueId };
}

/** A beer absence claim needs both the community-price and Pint Drop reads. */
function overviewDrinkPriceReadStatus(
  pub: boolean,
  activeLane: DrinkCategory,
  priceReadStatus: VenuePriceReadStatus,
  dropReadStatus: VenueDropReadStatus | undefined,
): VenuePriceReadStatus {
  if (!pub || activeLane !== "beer") return priceReadStatus;
  if (venuePriceFallbackPending(null, priceReadStatus, dropReadStatus)) return "loading";
  if (dropReadStatus === "unavailable") return "degraded";
  return priceReadStatus;
}

/**
 * What the price area below the drink rows does on this pub, and whether the
 * block above it may still word an absence.
 *
 * A module-scope helper on purpose: the tab is already at the complexity
 * ceiling, and these are two readings of one decided lane rather than render
 * work. `showsPriceSummary` restates no policy - it is the condition that
 * surface has always rendered under - and `laneLoggedPriceShown` asks
 * lib/venuePriceLane.ts rather than naming lanes itself.
 */
function overviewPriceAreaReach(
  venue: Venue,
  experienceLens: MapExperienceLens,
  drinkLensCategory: DrinkCategory | null | undefined,
  lane: VenuePriceLane | null,
): {
  showsPriceSummary: boolean;
  laneLoggedPriceShown: boolean;
  priceShownFromAnotherLane: boolean;
} {
  const showsPriceSummary =
    !drinkLensCategory &&
    (experienceLens !== "no-alcohol" ||
      venue.kind === "food" ||
      venue.kind === "restaurant");
  // "No beer price logged here yet" may not stand over a drinker's own log
  // (#1426 follow-up). Only a lane a DRINKER logged silences it: a sourced, listed,
  // baseline or modelled figure was logged by nobody, so the line stays true
  // beside those, unless a report rides below them.
  const drinkerLogShown = lane !== null && (venuePriceLaneIsDrinkerLog(lane) || venuePriceLaneReport(lane) !== null);
  return {
    showsPriceSummary,
    laneLoggedPriceShown: showsPriceSummary && drinkerLogShown,
    // A price is on screen but no drinker logged it: the absence line beside it
    // has to say which kind of absence it is.
    priceShownFromAnotherLane: showsPriceSummary && lane !== null && !drinkerLogShown,
  };
}

/**
 * The pint report that stands below the pub's price: one that the map does not paint, beside a price that nobody has
 * to confirm, or while another price can still arrive. Null when the report is the only figure here.
 */
function pintReportBelowPrice(
  rows: readonly CommunityPrice[] | undefined,
  lane: VenuePriceLane | null,
  pintDropAt: number | null | undefined,
  replacesEstimate: boolean,
  readsUnsettled: boolean,
): CommunityPrice | null {
  const pint = pintReportOffPin(rows, pintDropAt, replacesEstimate);
  if (!pint) return null;
  if (lane === null) return readsUnsettled ? pint : null;
  return lane.lane === "provisional" || lane.lane === "disputed" ? null : pint;
}

/** The pint report that is not the price of the pin. */
function pintReportOffPin(
  rows: readonly CommunityPrice[] | undefined, pintDropAt: number | null | undefined, replacesEstimate: boolean,
): CommunityPrice | null {
  const pint = freshestPintPrice(rows);
  return pint && !pint.fromPub && !paintsMap(pint, pintDropAt, replacesEstimate) ? pint : null;
}

/** The pint report that the drink list leaves out: the one below the price, or under another drink the one off the pin. */
function pintReportOutsideList(
  below: CommunityPrice | null, lens: DrinkCategory | null | undefined, ...pin: Parameters<typeof pintReportOffPin>
): CommunityPrice | null {
  return below ?? (lens ? pintReportOffPin(...pin) : null);
}

/**
 * THE ONE PRICE DOOR. The Overview's price area offers exactly one price
 * action, decided by `overviewPriceDoor` (lib/pintTrust.ts) over the trust
 * state the chip carries and the lane the area prints, never by a lane branch
 * here. Two kinds, one element: the log door opens the pub's own composer in
 * place and hides once it has (the open composer is then the price action),
 * and the confirm door (#1492) seeds the Pint Drop composer with the figure the
 * lane prints. Renders nothing on a venue that is not a pub, over an anchor
 * lane, or while the composer this door opens is already on screen.
 *
 * The third kind is the SPLIT'S door (captain 7 Sept 2026): a pub holding
 * £4.50 and £4.70 cannot be asked "Still £4.70?", because that names one of two
 * answers and calls the other a correction. It asks "Which did you pay?" and
 * offers one button per recorded figure, each seeding the composer with its own
 * price through the same seam the confirm door uses.
 */
function PriceDoor({
  venue,
  door,
  composerOpen,
  onLogTonightPrice,
  onConfirmPrice,
  hideLogDoor = false,
}: {
  venue: Venue;
  door: OverviewPriceDoor | null;
  composerOpen: boolean;
  onLogTonightPrice: () => void;
  onConfirmPrice?: (priceGbp: number) => void;
  hideLogDoor?: boolean;
}) {
  if (!door || !isPubVenue(venue) || composerOpen) return null;
  if (door.kind === "choose" && onConfirmPrice) {
    return (
      <div className="priceDoorChoice" data-price-door="choose">
        <p className="priceDoorAsk">{door.label}</p>
        <div className="priceDoorOptions">
          {door.prices.map((priceGbp) => (
            <button
              key={priceGbp}
              type="button"
              className="priceDoor"
              data-testid="choose-pint-cta"
              data-price-gbp={priceGbp.toFixed(2)}
              aria-label={confirmPintActionName(priceGbp, venue.name)}
              onClick={() => onConfirmPrice(priceGbp)}
            >
              {formatPrice(priceGbp)}
            </button>
          ))}
        </div>
      </div>
    );
  }
  if (door.kind === "confirm" && onConfirmPrice) {
    return (
      <button
        type="button"
        className="priceDoor"
        data-price-door="confirm"
        data-testid="confirm-pint-cta"
        aria-label={confirmPintActionName(door.priceGbp, venue.name)}
        onClick={() => onConfirmPrice(door.priceGbp)}
      >
        {door.label}
      </button>
    );
  }
  if (hideLogDoor) return null;
  return (
    <button
      type="button"
      className="priceDoor"
      data-price-door="log"
      data-testid="log-price-cta"
      aria-label={`${LOG_PRICE_DOOR_LABEL} at ${venue.name}`}
      onClick={onLogTonightPrice}
    >
      <PlusCircle size={16} aria-hidden="true" /> {LOG_PRICE_DOOR_LABEL}
    </button>
  );
}

/** The price door and, beside it, the quiet "That's wrong" door. Both fold away while the composer is open. */
function PriceDoorRow(props: Parameters<typeof PriceDoor>[0]) {
  const { venue, composerOpen, onLogTonightPrice } = props;
  return (
    <>
      <PriceDoor {...props} />
      {isPubVenue(venue) && !composerOpen ? (
        <VenueCorrectionDoor
          key={venue.id}
          venueId={venue.id}
          venueName={venue.name}
          onLogPrice={onLogTonightPrice}
          where="price"
        />
      ) : null}
    </>
  );
}

function DrinkerLogBlock({
  lane,
  bandArea,
  trustChipAttrs,
  priceRevealMotionClass,
  door,
}: {
  lane: VenuePriceLane;
  bandArea: PriceBandArea;
  trustChipAttrs: Record<string, string | undefined>;
  priceRevealMotionClass: string;
  door: ReactNode;
}) {
  const figure = venuePriceLaneObservedGbp(lane);
  const uncheckedBy = venuePriceLaneUncheckedBy(lane);
  return (
    <div
      className="contributorPrice"
      {...trustChipAttrs}
      data-price-check={uncheckedBy !== null ? "unchecked" : undefined}
    >
      {lane.lane === "disputed" ? (
        <PriceBadge variant="current" className={priceRevealMotionClass}>
          {pintPriceSplitRange(lane.split)}
        </PriceBadge>
      ) : figure !== null ? (
        <PriceBadge
          variant="current"
          className={priceRevealMotionClass}
          band={uncheckedBy !== null ? null : priceBand(figure, bandArea)}
        >
          {formatPrice(figure)}
        </PriceBadge>
      ) : null}
      {door}
    </div>
  );
}

/** Below the pub's price: the price that a drinker logged and nobody has confirmed yet, unless `saidBelow` says it. */
function DrinkerReportNote({ lane, saidBelow }: { lane: VenuePriceLane; saidBelow?: number | null }) {
  const report = venuePriceLaneReport(lane);
  if (!report || (report.lane === "provisional" && report.provisionalPrice === saidBelow)) return null;
  return (
    <small>
      {loggedPricesSentence(report.lane === "disputed" ? report.split.prices : [report.provisionalPrice])}
    </small>
  );
}

/**
 * What the price area says over a pub with no lane to render.
 *
 * A READ WE COULD NOT RUN IS NOT AN EMPTY PUB (review finding F-8). Every
 * first-drop line claims nobody has logged a price here, and that claim needs
 * an answered read behind it. The one door still rides either way, so a reader
 * who came to log a price still can.
 */
function UnpricedPubBlock({
  venue,
  dropReadStatus,
  hasDeals,
  door,
  replacesEstimate,
}: {
  venue: Venue;
  replacesEstimate: boolean;
  dropReadStatus?: VenueDropReadStatus;
  hasDeals: boolean | null;
  door: ReactNode;
}) {
  if (firstDropNudgeMayClaimAbsence(dropReadStatus) && hasDeals === false) {
    return <FirstDropNudge venueId={venue.id} replacesEstimate={replacesEstimate}>{door}</FirstDropNudge>;
  }
  return (
    <div className="firstDropNudge" role="note">
      <p className="firstDropNudgeLine">{firstDropNudgeMayClaimAbsence(dropReadStatus) ? "No regular pint price logged here yet." : DROP_READ_UNAVAILABLE_LINE}</p>
      {door}
    </div>
  );
}

function VenuePriceSummary({
  venue,
  lane,
  confirmedPrice,
  composerOpen,
  dropReadStatus,
  priceReadStatus,
  hasDeals,
  onLogTonightPrice,
  onConfirmPrice,
  hideLogDoor,
  priceRevealMotionClass = "",
  replacesEstimate,
  reportBelowGbp,
}: {
  venue: Venue;
  /** `canReplaceEstimate` for this venue, the same input the map merge uses. */
  replacesEstimate: boolean;
  /** The logged price that the tab prints below this block. One log gets one sentence. */
  reportBelowGbp?: number | null;
  /** The decided lane, taken once by the tab and never re-decided here, so the
   *  block above and this row cannot answer from two readings of one pub. */
  lane: VenuePriceLane | null;
  confirmedPrice?: ConfirmedPriceInput | null;
  /** True while the pub's own composer is on screen below, so the log door
   *  folds away rather than standing beside the form it opens. */
  composerOpen: boolean;
  /** Where this pub's own Pint Drop read got to. A failed read may not be
   *  worded as a pub with no price on it (review finding F-8). */
  dropReadStatus?: VenueDropReadStatus;
  priceReadStatus: VenuePriceReadStatus;
  hasDeals: boolean | null;
  onLogTonightPrice: () => void;
  /** The second drinker's door: opens the Pint Drop composer seeded with the
   *  logged-once figure (lib/pintDropSecondDrinker.ts). */
  onConfirmPrice?: (priceGbp: number) => void;
  hideLogDoor?: boolean;
  priceRevealMotionClass?: string;
}) {
  if (isPubVenue(venue) && venuePriceFallbackPending(lane, priceReadStatus, dropReadStatus)) {
    return <div className="contributorPrice" role="status">{PRICE_PENDING_LINE}</div>;
  }
  const bundle = venueBundlePrices(venue);
  const estimate = venuePriceLaneEstimate(lane, bundle);
  const priceStanding = priceStandingFor({
    confirmed: confirmedPrice ?? null,
    listed: bundle.listed ?? null,
    estimate,
  });
  // THE TRUST CHIP. Every drop-lane row below carries `data-pint-trust`, the
  // one state lib/pintTrust.ts reads this lane as, so a browser test can hold
  // the chip to the state and the second-drinker action has one thing to mount
  // against. Not a drop lane means no attribute, not "none".
  const trustChipState = trustChipStateFor(lane, priceStanding.standing);
  const trustChipAttrs = trustChipState
    ? { "data-pint-trust": trustChipState, "data-venue-id": venue.id }
    : {};
  const bandArea = priceBandAreaForVenue(venue.id, venue);
  // THE ONE DOOR, decided once here and appended to whichever lane block
  // renders, so no lane can grow a second invitation of its own.
  // "That's wrong" rides beside it as a quiet text door, never a second price
  // door: it wears no `priceDoor` class, and its price choice opens this same
  // log action rather than posting anything.
  const door = (
    <PriceDoorRow
      venue={venue}
      door={overviewPriceDoor(trustChipState, lane)}
      composerOpen={composerOpen}
      onLogTonightPrice={onLogTonightPrice}
      onConfirmPrice={onConfirmPrice}
      hideLogDoor={hideLogDoor}
    />
  );

  if (lane?.lane === "anchor") {
    return (
      <div className="contributorPrice">
        {/* NO BAND. An anchor is a cocktail or a course, not a pint, and the
            pint terciles say nothing about it. */}
        <PriceBadge variant="current">
          {formatPrice(venue.cheapestPrice)}
        </PriceBadge>
      </div>
    );
  }

  if (lane?.lane === "contributor") {
    return (
      <div className="contributorPrice" {...trustChipAttrs}>
        <PriceBadge
          variant="current"
          band={priceBand(lane.contributorPrice, bandArea)}
        >
          {formatPrice(lane.contributorPrice)}
        </PriceBadge>
        {door}
      </div>
    );
  }

  if (lane?.lane === "sourced") {
    return (
      <div className="contributorPrice" {...trustChipAttrs}>
        <PriceBadge
          variant="current"
          band={priceBand(venue.cheapestPrice, bandArea)}
        >
          {formatPrice(venue.cheapestPrice)}
        </PriceBadge>
        <DrinkerReportNote lane={lane} saidBelow={reportBelowGbp} />
        {door}
      </div>
    );
  }

  if (lane?.lane === "listed") {
    const pintShare = listedCheapPintShare(venue, { standing: "listed", cheapestPrice: lane.listed.priceGbp }, bandArea);
    return (
      <div className="contributorPrice" {...trustChipAttrs}>
        <PriceBadge band={priceBand(lane.listed.priceGbp, bandArea)}>
          {formatPrice(lane.listed.priceGbp)}
        </PriceBadge>
        <DrinkerReportNote lane={lane} saidBelow={reportBelowGbp} />
        {door}
        {pintShare ? <SharePintButton share={pintShare} className="venuePintShare" /> : null}
      </div>
    );
  }

  if (lane?.lane === "estimate") {
    return (
      <div className="contributorPrice" {...trustChipAttrs}>
        <TrustPill decision={priceStanding} area={bandArea} />
        <DrinkerReportNote lane={lane} saidBelow={reportBelowGbp} />
        {door}
      </div>
    );
  }

  // A DRINKER'S OWN LOG, in its two honest endings: one report, or two reports
  // that disagree. One branch and one block, because it is one claim about one
  // pub, and sibling branches here are what let the split arrive worded as a
  // lone report.
  if (lane && venuePriceLaneIsDrinkerLog(lane)) {
    return (
      <DrinkerLogBlock
        lane={lane}
        bandArea={bandArea}
        trustChipAttrs={trustChipAttrs}
        priceRevealMotionClass={priceRevealMotionClass}
        door={door}
      />
    );
  }

  if (lane?.lane === "baseline") {
    // "Share this pint": only a cheap pint listed by a named publisher on a
    // known day, and only the figure this block prints. Not a price door.
    const pintShare = listedCheapPintShare(venue, lane, bandArea);
    return (
      <div className="contributorPrice" {...trustChipAttrs}>
        <PriceBadge
          variant="baseline"
          band={priceBand(venue.cheapestPrice, bandArea)}
        >
          {formatPrice(venue.cheapestPrice)}
        </PriceBadge>
        <DrinkerReportNote lane={lane} saidBelow={reportBelowGbp} />
        {door}
        {pintShare ? <SharePintButton share={pintShare} className="venuePintShare" /> : null}
      </div>
    );
  }

  return isPubVenue(venue) ? (
    <UnpricedPubBlock venue={venue} dropReadStatus={dropReadStatus} hasDeals={hasDeals} door={door} replacesEstimate={replacesEstimate} />
  ) : null;
}

/**
 * THE PRICE ANSWER HAS LANDED when the price block prints a figure somebody
 * observed. A modelled estimate is nobody's observation, and a split has no one
 * figure, so neither counts.
 */
function overviewPriceAnswered(
  showsPriceSummary: boolean,
  lane: VenuePriceLane | null,
): boolean {
  if (!showsPriceSummary || !lane || lane.lane === "estimate") return false;
  return venuePriceLaneObservedGbp(lane) !== null;
}

/**
 * The amenity row, or nothing. A venue nobody stated an amenity for renders no
 * row at all rather than an empty box.
 *
 * Labels are reader-facing words, not data keys: "0.0" alone read as a leaked
 * number and lowercase one-worders read as raw tags (owner audit). Sentence
 * case, self-explanatory, still chip-short.
 */
function amenityRow(
  chips: ReadonlyArray<{ key: string; label: string; status: AmenityStatus }>,
) {
  if (chips.length === 0) return null;
  return (
    <div className="amenityRow">
      {chips.map(({ key, label, status }) => (
        <Amenity key={key} status={status} label={label} />
      ))}
    </div>
  );
}

/**
 * What the kitchen is known to do, or nothing. Same shape as the markup it
 * replaces: the sentence prints when food is stated, the chips print when there
 * are any, and a pub with neither renders no row.
 *
 * Under them, the drinker's word on tonight's kitchen ("Kitchen open, said
 * @handle 20 min ago") and the two taps that say it (launch review A1). It sits
 * on the food row and only there: a pub with no food row has no kitchen to ask
 * about. It is a dated report, never hours.
 */
function cuisineRow(servesFood: boolean, cuisineTags: readonly string[], venueId: string) {
  if (!servesFood && cuisineTags.length === 0) return null;
  return (
    <div className="cuisineRow" aria-label="Food and cuisine">
      {servesFood ? (
        <p className="cuisineServes">
          <strong>Serves food</strong>
          {cuisineTags.length === 0
            ? ". Plates available; check the board for tonight’s kitchen."
            : null}
        </p>
      ) : null}
      {cuisineTags.length > 0 ? (
        <div className="cuisineTags">
          {cuisineTags.map((tag) => (
            <span key={tag} className="cuisineChip">
              {tag}
            </span>
          ))}
        </div>
      ) : null}
      <VenueKitchenReport key={venueId} venueId={venueId} />
    </div>
  );
}

/**
 * Only publicly-confirmed access facts, shown as chips, plus the quiet-hours
 * line when there is one. A pub with no confirmed access facts shows nothing
 * here, never a "No", per the provenance-honesty rule.
 */
function accessibilityRow(accessChips: readonly string[], quietHours: string | null) {
  if (accessChips.length === 0 && !quietHours) return null;
  return (
    <>
      {accessChips.length > 0 ? (
        <div className="accessibilityChips" aria-label="Confirmed accessibility">
          {accessChips.map((label) => (
            <span key={label} className="accessibilityChip">
              {label}
            </span>
          ))}
        </div>
      ) : null}
      {quietHours ? (
        <p className="accessibilityQuietHours">
          <strong>Quiet hours:</strong> {quietHours}
        </p>
      ) : null}
    </>
  );
}

/**
 * Whether the Price fold has anything it can show. Every block in it is
 * already conditional; this is the same conditions read once, so a fold with
 * nothing in it never renders a summary. The Spoons row and the history line
 * ride the resting pint view, which every pub already passes.
 */
function overviewPriceFoldPresent(
  experienceLens: MapExperienceLens,
  showsPriceSummary: boolean,
  pub: boolean,
): boolean {
  return experienceLens !== "food" || showsPriceSummary || pub;
}

/**
 * How the journey fold mounts. The inspector names a caller's "check the last
 * train" ask with `journeyFoldOpenKey`, the same key it gives the getting-home
 * fold it opens, and the journey fold takes that key and mounts open, so the
 * ask that opens the getting-home fold also opens the fold around it. With no
 * ask it mounts shut under a fixed key.
 */
function journeyFoldMount(openKey: string | null | undefined): { key: string; open: boolean } {
  return openKey ? { key: `journey:${openKey}`, open: true } : { key: "journey", open: false };
}

/**
 * The board reader's door (round 5): pubs only, and never prefetched, because
 * the link prefetch fence refuses prefetching a heavy route. Its own component
 * so the tab's render keeps its complexity budget.
 */
function BoardReaderDoor({ venue }: { venue: Venue }) {
  return isPubVenue(venue) ? <a className="venuePubPageLink" data-testid="board-reader-door" href={`/pubs/${encodeURIComponent(venue.id)}#board`}>Photo of the board</a> : null;
}

function PubPageLink({ venue }: { venue: Venue }) {
  if (!isPubVenueKind(venue.kind)) return null;
  return (
    <Link<string> prefetch={false} className="venuePubPageLink" href={`/pubs/${encodeURIComponent(venue.id)}` as Route}>
      See the full page
    </Link>
  );
}

function overviewLeadLaneNoun(experienceLens: MapExperienceLens, leadLane: Parameters<typeof drinkLaneNoun>[0]) {
  return experienceLens === "no-alcohol"
    ? NO_ALCOHOL_LENS_PRICE_NOUN
    : drinkLaneNoun(leadLane);
}

export default function VenueOverviewTab({
  venue,
  phonePrice = false,
  actionCard,
  tab,
  cityId,
  latestContributorPrice,
  latestPintDropAt,
  confirmedPrice,
  provisionalPrice,
  disputedPrice,
  dropReadStatus,
  communityPrices,
  experienceLens,
  drinkLensCategory = null,
  lensPriceShown = false,
  lensPriceStatus = "ready",
  lensNoun = null,
  presenceState,
  markPresenceHere,
  leavePresenceHere,
  userLocation,
  locationRequestStatus,
  onRequestLocation,
  onClearLocation,
  onLogTonightPrice,
  onConfirmPrice,
  onOpenVisitReports,
  onOpenDrinks,
  priceEntryAllowed,
  priceSignInRequested,
  priceAuthLoading,
  priceFocusRequest,
  zoneIndex,
  cheaperNearby = null,
  onComparePints,
  onLogged,
  priceRevealMotionClass = "",
  revealRecord = false,
  revealRecordLate = false,
  now,
  gettingHome = null,
  journeyFoldOpenKey,
}: {
  venue: Venue;
  phonePrice?: boolean;
  actionCard?: (onLog: () => void, priceEntryOpen: boolean) => ReactNode;
  tab: TabKey;
  cityId: CityId;
  latestContributorPrice: number | null | undefined;
  /** Epoch ms of the latest Pint Drop (unmerged drop signal) - lets the
   *  submit receipt refuse to claim the map when a newer drop outranks the
   *  community figure in mergeCommunityPriceSignals. */
  latestPintDropAt?: number | null;
  /** The venue's live Pint Drop confirmation, as `priceStandingFor` takes it,
   *  or null when nobody has confirmed a price here. Read seam only: the
   *  confirmation is minted on the server (lib/pintDropConfirm.server.ts) and
   *  never derived in a render. */
  confirmedPrice?: ConfirmedPriceInput | null;
  /** A pint report that has NOT earned the map, for the price area
   *  alone. It reaches no band, no bucket and no pin figure. */
  provisionalPrice?: ProvisionalPriceInput | null;
  /** The figures this pub's drinkers DISAGREE about, for the price
   *  area alone. Two prices have no one band, so it reaches no pin figure. */
  disputedPrice?: DisputedPriceInput | null;
  /** Where this pub's Pint Drop read got to (review finding F-8). */
  dropReadStatus?: VenueDropReadStatus;
  /** Community price layer - the dated submission row plus the submit card. */
  communityPrices: CommunityPricesState;
  experienceLens: MapExperienceLens;
  /** Selected-drink map lens (e.g. coffee). Never the no-alcohol experience. */
  drinkLensCategory?: DrinkCategory | null;
  lensPriceShown?: boolean;
  lensPriceStatus?: CategoryPriceIndexStatus;
  lensNoun?: string | null;
  presenceState: PresenceState;
  markPresenceHere: () => void;
  leavePresenceHere: () => void;
  userLocation: JourneyPoint | null;
  locationRequestStatus: LocationRequestStatus;
  onRequestLocation: () => void;
  onClearLocation: () => void;
  /** The getting-home fold, beside getting there. It was the seventh tab. */
  gettingHome?: ReactNode;
  /** A caller's "check the last train" ask, by its key, or null. Opens the
   *  journey fold on mount, once per new key; the reader can still shut it. */
  journeyFoldOpenKey?: string | null;
  /** The log door: the community price path, soft-gated by the sheet, which
   *  answers by raising `priceFocusRequest` or `priceSignInRequested`. */
  onLogTonightPrice: () => void;
  /** Opens the Pint Drop composer seeded with a logged-once figure, so a
   *  second drinker can confirm it (lib/pintDropSecondDrinker.ts). */
  onConfirmPrice?: (priceGbp: number) => void;
  /** Opens Lore, where the full Visit Report composer and list live. */
  onOpenVisitReports: () => void;
  onOpenDrinks?: () => void;
  priceEntryAllowed: boolean;
  priceSignInRequested: boolean;
  priceAuthLoading: boolean;
  priceFocusRequest: number;
  /** Per-zone median pint index from the map's priced pubs — zone fallback
   *  when the Pint Index league has no borough row for this pub. */
  zoneIndex?: ZonePintIndex | null;
  /** The closest pub with a lower figure for the map's drink. Above the folds, so the first view has it. */
  cheaperNearby?: ReactNode;
  onComparePints?: () => void;
  /** Refresh this venue's Pint Drops after a successful Log it. */
  onLogged?: (venueId: string) => void;
  priceRevealMotionClass?: string;
  revealRecord?: boolean;
  revealRecordLate?: boolean;
  now?: number;
}) {
  // Known-true accessibility facts only (PRD issue #28). Unknown/known-false
  // facets render nothing — never a "No" — per the provenance-honesty rule.
  const accessChips = accessibilityChipLabels(venue);
  const quietHours = quietHoursLabel(venue);

  const amenityStatus = useMemo(() => venueAmenityStatus(venue), [venue]);
  const servesFood = amenityStatus.food === "known-true";
  // The cuisine row below prints "Serves food" in words whenever it is known,
  // so the chip would say it twice on one sheet. The shorter row makes that
  // visible; drop the chip and let the sentence carry it.
  const amenityChips = useMemo(
    () => amenityChipsFor(venue, amenityStatus).filter((chip) => chip.key !== "food"),
    [venue, amenityStatus],
  );

  // Soft cuisine chips (Wave E) — curated id map ∪ searchText keywords.
  const cuisineTags = useMemo(
    () =>
      cuisineTagsForVenue({
        id: venue.id,
        name: venue.name,
        searchText: venue.filterHints?.searchText,
        hintTags: venue.filterHints?.cuisineTags,
      }),
    [venue.id, venue.name, venue.filterHints?.searchText, venue.filterHints?.cuisineTags],
  );

  // This tab makes a claim about what is logged here, so it asks for the read
  // itself rather than inheriting it from the pub-only submit card below: a
  // bar or a restaurant belongs in the no-alcohol view and would otherwise sit
  // for ever on a read that never started.
  const loadVenue = communityPrices.loadVenue;
  useEffect(() => {
    loadVenue(venue.id);
  }, [loadVenue, venue.id]);

  // THE COMPOSER IS FOLDED UNTIL THE DOOR OPENS IT. Three things open it, and
  // every one is already a decision the sheet made: the sheet answered the log
  // door with a focus request, it answered with the sign-in gate, or a ranked
  // evidence mission for this pub arrived (the mission IS the ask, so it opens
  // on its own). The mission read is taken here rather than one component down
  // so the door and the form can never both stand on one screen.
  const pub = isPubVenue(venue);
  const { mission, promptSlot, priceEntryOpen, markPriceLogged } = useOverviewPriceEntry({
    venueId: venue.id,
    pub,
    priceEntryAllowed,
    priceSignInRequested,
    priceFocusRequest,
    onLogTonightPrice,
  });
  const { logTonightPrice } = promptSlot;

  // The ordinary view names the freshest category; the no-alcohol view admits
  // only its two categories, while the food view reserves this slot for the
  // sourced menu anchor below. Sheet visibility remains independent of map
  // authority, which still requires category-specific trust gates.
  const restingPintView = experienceLens === "all" && !drinkLensCategory;
  const namedPintView = experienceLens === "all" && drinkLensCategory === "beer";
  const venueReadStatus =
    communityPrices.venuePriceStatus.get(venue.id) ?? "idle";
  const communityRows = communityPrices.byVenueId.get(venue.id);
  // What the prices-by-drink section may show, and which drink it reads first.
  // The food view reserves the slot for the sourced menu anchor below, and the
  // no-alcohol view admits only its own two categories; every other view shows
  // the pub's whole drink list with the map's lane at the top.
  const { rows: drinkPriceRows, lane: leadLane } = venueDrinkPriceView(
    communityRows,
    experienceLens,
    drinkLensCategory,
  );
  // Which lane leads, and what it is called in a sentence. The no-alcohol view
  // joins two categories, so it keeps its own shared noun rather than naming
  // one of them and hiding the other.
  const leadLaneNoun = overviewLeadLaneNoun(experienceLens, leadLane);
  // Community reports cover a category, never a narrower choice such as tea.
  const specificDrink = drinkLensCategory && lensNoun !== drinkLensPriceNoun(drinkLensCategory) ? lensNoun : null;
  const drinkReadStatus = drinkLensCategory && lensPriceStatus !== "ready"
    ? lensPriceStatus === "degraded" ? "degraded" : "loading"
    : overviewDrinkPriceReadStatus(pub, leadLane, venueReadStatus, dropReadStatus);

  const replacesEstimate = canReplaceEstimate(venue, latestContributorPrice, zoneIndex);
  const paintedPint = {
    latestContributorPrice,
    latestPintDropAt,
    communityRows: communityRows,
    replacesEstimate,
  };
  const lanePint = mapPaintedPint(paintedPint);

  // Sourced attribution, an optional field on the runtime venue object.
  const sourcedPrice = (venue as PricedVenue).sourcedPrice ?? null;

  // ONE precedence, taken ONCE for this tab and shared with the first-drop gate
  // (lib/venuePriceLane.ts), so a reordered or added lane cannot leave the nudge
  // behind and the two blocks below cannot read one pub two ways.
  const priceLane = venuePriceLane(
    venue,
    lanePint?.priceGbp,
    sourcedPrice,
    venueBundlePrices(venue, zoneIndex),
    provisionalPrice,
    disputedPrice,
  );
  // The dial, the area line and the history line compare the headline's own pint.
  // A report that has not earned the map is not compared.
  const comparedPintGbp = priceLane && priceLane.lane !== "provisional" ? venuePriceLaneObservedGbp(priceLane) : null;
  const { showsPriceSummary, laneLoggedPriceShown, priceShownFromAnotherLane } = overviewPriceAreaReach(
    venue,
    experienceLens,
    drinkLensCategory,
    priceLane,
  );
  const reportBelow = showsPriceSummary && pub
    ? pintReportBelowPrice(drinkPriceRows, priceLane, latestPintDropAt, replacesEstimate,
      venuePriceFallbackPending(priceLane, venueReadStatus, dropReadStatus) || !firstDropNudgeMayClaimAbsence(dropReadStatus))
    : null;
  const unlistedReport = pintReportOutsideList(reportBelow, namedPintView ? null : drinkLensCategory, drinkPriceRows, latestPintDropAt, replacesEstimate);
  const drinkInviteOwnedElsewhere = drinkInviteOwnedByPriceArea(
    showsPriceSummary,
    pub,
    priceEntryOpen || phonePrice,
  );

  // The install ask waits for this (lib/priceAnswerMoment.ts). A mark in
  // sessionStorage, never a beacon.
  const priceAnswered = (namedPintView && lensPriceShown) || overviewPriceAnswered(showsPriceSummary, priceLane);
  useEffect(() => {
    if (priceAnswered) markPriceAnswerMoment("venue-price");
  }, [priceAnswered]);

  const emptyRestaurantPrice = venue.kind === "restaurant" && restingPintView && !priceLane && !drinkPriceRows?.length;
  const priceFoldPresent = !emptyRestaurantPrice && overviewPriceFoldPresent(experienceLens, showsPriceSummary, pub);
  const journeyFold = journeyFoldMount(journeyFoldOpenKey);
  const deals = useDealPrices(venue.id, isPubVenue(venue));

  const priceEntry = pub ? (
    <VenuePriceEntryPanel
      key={venue.id}
      venueId={venue.id}
      venueName={venue.name}
      communityPrices={communityPrices}
      canSubmitPrice={priceEntryAllowed}
      showSignInGate={priceSignInRequested}
      focusSignIn={priceSignInRequested}
      authLoading={priceAuthLoading}
      baselinePriceGbp={latestContributorPrice ?? venue.cheapestPrice}
      replaceEstimate={replacesEstimate}
      latestPintDropAt={latestPintDropAt}
      focusRequest={priceFocusRequest}
      includeSignals={false}
      open={priceEntryOpen}
      laneCategory={leadLane}
      mission={mission.mission}
      missionPending={mission.pending}
      onDismissMission={mission.dismiss}
      onMissionFulfilled={mission.complete}
      afterPrice={
        <div className="vpsubQuick">
          <Button type="button" variant="ghost" onClick={onOpenVisitReports}>Noise and seating</Button>
          {onOpenDrinks ? <Button type="button" variant="ghost" onClick={onOpenDrinks}>Rate a drink</Button> : null}
        </div>
      }
      onLogged={(loggedId) => {
        markPriceLogged(loggedId);
        onLogged?.(loggedId);
      }}
    />
  ) : null;

  const drinkPrices = (part: "all" | "lane" | "others") =>
    experienceLens === "food" ? null : (
      <>
      <VenueDrinkPrices
        venueId={venue.id}
        venueName={venue.name}
        rows={unlistedReport ? drinkPriceRows?.filter((row) => row !== unlistedReport) : drinkPriceRows}
        activeLane={specificDrink ? null : leadLane}
        laneNoun={specificDrink ?? `regular ${leadLaneNoun}`}
        readStatus={drinkReadStatus}
        laneLoggedPriceShown={laneLoggedPriceShown || lensPriceShown || Boolean(reportBelow)}
        absenceBelowPrice={priceShownFromAnotherLane}
        inviteOwnedElsewhere={drinkInviteOwnedElsewhere}
        communityPrices={communityPrices}
        onLogPrice={logTonightPrice}
        canLog={isPubVenue(venue)}
        part={part}
      />
      {part === "others" ? <VenueListedDrinks venue={venue} communityRows={drinkPriceRows} resting={restingPintView || namedPintView} /> : null}
      </>
    );
  const pubPintView = restingPintView && pub && !lensPriceShown;
  const areaCompare = pubPintView ? (
    <VenueAreaPriceCompare
      priceGbp={comparedPintGbp}
      primaryBorough={venue.primaryBorough}
      zone={venue.zone}
      zoneIndex={zoneIndex}
    />
  ) : null;

  return (
    <>
      {actionCard?.(logTonightPrice, priceEntryOpen)}
    <div
      role="tabpanel"
      id="venuePanel-overview"
      aria-labelledby="venueTab-overview"
      className="venueTabPanel"
      hidden={tab !== "overview"}
    >
      <SunChaserVenueLine venueId={venue.id} />
      {phonePrice ? priceEntry : null}
      {phonePrice ? areaCompare : null}
      {/* A price mission can arrive while someone is comparing. Only an
          explicit request to log a price takes the comparison out of the way. */}
      {tab === "overview" && (restingPintView || namedPintView) && !priceFocusRequest && !priceSignInRequested && cityId === "london"
        && !isNationalBaseVenueId(venue.id) && isPublicRankablePub(venue) && (venue.prices?.length || (namedPintView && lensPriceShown)) ? (
        <div onClickCapture={(event) => {
          if (event.target instanceof Element && event.target.closest("details:not([open]) > summary")) onComparePints?.();
        }}>
          <NearbyPints key={venue.id} venueId={venue.id} rows={pubPintRows(venue.prices ?? [])}
            preferred={namedPintView && lensPriceShown ? specificDrink ?? undefined : undefined} />
        </div>
      ) : null}
      {phonePrice ? drinkPrices("others") : null}
      {cheaperNearby}
      <PubWhatsOn venueId={venue.id} />
      <PubHappyHour venueId={venue.id} enabled={restingPintView || namedPintView} />
      <OverviewFold
        key={phonePrice ? `price:${venue.id}` : "price"}
        foldKey="price"
        venueKind={venue.kind}
        present={priceFoldPresent}
        compact={phonePrice}
        drinkNoun={drinkLensCategory && !namedPintView ? lensNoun ?? drinkLensPriceNoun(drinkLensCategory) : null}
      >
        {/* Tonight's community prices sit ATOP the price on record, never
            instead of it: their own rows, their own dated badges, and the
            sourced / baseline row below still renders untouched. A submission
            is an extra dated observation - it never overwrites a scraped or
            sourced figure. One row per drink, the map's lane first, so a
            cocktail map never opens a pub on somebody's coffee.
            Reporting stays public on every row because a reader must be able
            to challenge a displayed observation without becoming a
            contributor. The flag is recorded for a human - it does not hide
            the row. */}
        {drinkPrices(phonePrice ? "lane" : "all")}
        {isPubVenue(venue) ? <VenueDealPricesView result={deals} experienceLens={experienceLens} drinkLensCategory={namedPintView ? null : drinkLensCategory} /> : null}
        <MatesPricesLine venueId={venue.id} />
        {/* The shared price lane owns precedence. Never imply a live feed.
            Non-pub venues carry a type-specific anchor (a cocktail, a doner).
            It renders under its own label with date and source, never as a
            pint figure. A selected-drink lens already answered above, so a
            beer baseline must not stand in for coffee (or wine, or soft
            drink). */}
        {showsPriceSummary ? (
          <VenuePriceSummary
            venue={venue}
            lane={priceLane}
            confirmedPrice={confirmedPrice}
            composerOpen={priceEntryOpen}
            dropReadStatus={dropReadStatus}
            priceReadStatus={venueReadStatus}
            hasDeals={deals.status === "ready" ? deals.deals.length > 0 : null}
            onLogTonightPrice={logTonightPrice}
            onConfirmPrice={onConfirmPrice}
            hideLogDoor={phonePrice}
            replacesEstimate={replacesEstimate}
            reportBelowGbp={reportBelow?.priceGbp}
            priceRevealMotionClass={
              drinkPriceRows?.length ? "" : priceRevealMotionClass
            }
          />
        ) : null}
        {reportBelow ? (
          <div className="contributorPrice venuePriceReportBelow">
            <LoggedPriceNote price={reportBelow} communityPrices={communityPrices} venueName={venue.name} />
          </div>
        ) : null}
        {priceShownFromAnotherLane && experienceLens !== "food" ? (
          <VenueDrinkAbsence
            rows={drinkPriceRows}
            activeLane={leadLane}
            laneNoun={`regular ${leadLaneNoun}`}
            readStatus={overviewDrinkPriceReadStatus(pub, leadLane, venueReadStatus, dropReadStatus)}
          />
        ) : null}
        {namedPintView && pub && !phonePrice ? (
          <PriceDoorRow venue={venue} door={overviewPriceDoor(null, null)}
            composerOpen={priceEntryOpen} onLogTonightPrice={logTonightPrice} />
        ) : null}
        {!phonePrice ? priceEntry : null}
        <BoardReaderDoor venue={venue} />
        {/* The late price reads land at the FOOT of the Price fold, under the
            door and the composer, so the one price action never moves under a
            finger while they arrive. */}
        {/* What a tenner buys here, when this pub is one of the Wetherspoons
            the Spoons value ranking holds. Its own heading names the question,
            so it reads on its own away from today's price, and it renders
            nothing for every other pub. Never a price lane: the figure is a
            units count somebody else read off a menu (lib/spoonsValue.ts). */}
        <VenueSpoonsValueRow venueId={venue.id} visible={restingPintView} />
        {/* What a pint here used to cost: one dated figure from the archives,
            against the price on record now. Its line prints both figures
            ("£3.10 in Jun 2019. £5.40 now."), so it reads on its own away from
            today's price. History only - the old figure never enters bands,
            pins, cheapest buckets or the Pint Index (lib/priceHistory.ts).
            Renders nothing for a pub with no history. Hidden under a drink
            lens: an old pint does not answer coffee. */}
        {restingPintView ? (
          <VenuePriceThen
            venueId={venue.id}
            // "Now" is only offered where today's figure is a pint. A bar or
            // food venue's cheapestPrice is an anchor price (a cocktail, a
            // dish), so it is withheld rather than compared against an old pint.
            currentPriceGbp={isPubVenue(venue) ? comparedPintGbp : null}
          />
        ) : null}
        {/* Patch yardstick: this pint against the borough Pint Index average,
            or the fare-zone median when the Index has no row. Its line names
            the pint it compares ("£4.20 here."), so it reads on its own away
            from the price block. Renders nothing without a yardstick.
            Beside it, where this pint sits against its city: a half-dial of the
            city's three price bands, read through lib/priceBand.ts like the
            pin, so the two can never disagree. Renders nothing without a pint. */}
        {phonePrice ? null : areaCompare}
        {pubPintView ? <VenuePintNeedle venueId={venue.id} priceGbp={comparedPintGbp} /> : null}
      </OverviewFold>
      {/* No plan action here at any width: the action card's ONE plan door
          (components/map/inspector/VenueActionCard.tsx, lib/venuePlanDoor.ts)
          owns adding this pub, and stays in view while this tab scrolls. */}
      <OverviewFold foldKey="tonight" compact={phonePrice}>
        <VenueOccupancyRow
          venueId={venue.id}
          active={tab === "overview"}
          revealRecord={revealRecord}
          revealRecordLate={revealRecordLate}
        />
        <VenueWeatherRecommendations
          key={`weather-recommendations-${venue.id}`}
          venueId={venue.id}
          venueName={venue.name}
        />
        <PresenceHere
          venueName={venue.name}
          presenceState={presenceState}
          promptOwned={promptSlot.owner === "presence"}
          onClaimPrompt={() => promptSlot.claim("presence")}
          markPresenceHere={markPresenceHere}
          leavePresenceHere={leavePresenceHere}
        />
      </OverviewFold>
      {/* Keyed by the caller's "check the last train" ask, so each ask mounts
          this fold open around the getting-home fold it opens. */}
      <OverviewFold
        key={journeyFold.key}
        foldKey="journey"
        compact={phonePrice}
        openOnMount={journeyFold.open}
      >
        <VenueGettingThere
          venueId={venue.id}
          userLocation={userLocation}
          venueLocation={{ lat: venue.latitude, lng: venue.longitude }}
          londonTransit={cityId === "london"}
          locationRequestStatus={locationRequestStatus}
          onRequestLocation={onRequestLocation}
          onClearLocation={onClearLocation}
        />
        {gettingHome}
      </OverviewFold>
      {isBusinessVenueKind(venue.kind) ? <PubRewards venueId={venue.id} heading="h3" /> : null}
      <OverviewFold foldKey="pub" venueKind={venue.kind} compact={phonePrice}>
        <p className="venueAddress">{readableVenueAddress(venue.address)}</p>
        {/* The pub's own page: prices, hours, what's there and what your lot
            said, laid out on one screen (app/pubs/[id]). */}
        <PubPageLink venue={venue} />
        <VenueRecordSummary copy={venue.recordCopy} />
        <VenueActionStrip venue={venue} />
        <VenuePlacesDetails dogInHeader={!venue.kind || venue.kind === "pub" || venue.kind === "bar"} venue={venue} />
        <VenueSiteDetails venue={venue} />
        <VenueOsmDetails dogInHeader={!venue.kind || venue.kind === "pub" || venue.kind === "bar"} facts={venue.osmFacts} />
        {/* "That's wrong" on the hours and the listed facts above it: shut,
            wrong hours, or something else, sent to a person. */}
        <VenueCorrectionDoor
          key={venue.id}
          venueId={venue.id}
          venueName={venue.name}
          onLogPrice={logTonightPrice}
          offerPrice={isPubVenue(venue)}
          where="details"
        />
        {/* "From the pub" and the quiet "Run this pub?" door: one row. */}
        <VenueFromThePub venueId={venue.id} venueName={venue.name} claimNoun={isBusinessVenueKind(venue.kind) ? venueKindNoun(venue.kind) : null} />
        <CityPlaceStrip
          venueId={venue.id}
          venueName={venue.name}
          latitude={venue.latitude}
          longitude={venue.longitude}
          primaryBorough={venue.primaryBorough}
          cityId={cityId}
        />
        {/* "What people say" (task A3) — AI-synthesised third-party buzz via
            CityMCP, honestly labelled. Never community/editorial content. */}
        <VenueBuzz
          venueId={venue.id}
          venueName={venue.name}
          latitude={venue.latitude}
          longitude={venue.longitude}
          primaryBorough={venue.primaryBorough}
          cityId={cityId}
        />
        {/* Fresh-facts layer (Cycle 15 Lane A): an engraved brass plaque when
            a venue-matched award fact exists for this pin. Renders nothing
            otherwise. */}
        <VenueAwardBadge venueId={venue.id} />
        {amenityRow(amenityChips)}
        {cuisineRow(servesFood, cuisineTags, venue.id)}
        {accessibilityRow(accessChips, quietHours)}
        {/* FSA food hygiene rating (FHRS), matched by postcode + fuzzy name
            server-side. Renders nothing for an unmatched pub. Said once: the
            place strip above stays silent once the FSA has answered. */}
        <VenueHygiene
          venueId={venue.id}
          venueName={venue.name}
          address={venue.address}
        />
        {/* Read-first community observations: character, access and eating
            sit here so drinkers see them without opening price submit.
            Authoring stays on the price-entry path (VenuePriceEntryPanel). The
            same venue-price read status feeds both, so a failed lookup never
            words as an empty pub. */}
        <VenueCommunitySignals
          venueId={venue.id}
          venueName={venue.name}
          signals={communityPrices.signalsByVenueId.get(venue.id) ?? []}
          readStatus={venueReadStatus}
          now={now}
          readOnly
        />
      </OverviewFold>
      <OverviewFold foldKey="record" compact={phonePrice}>
        {canLogDiaryVisit(venue.kind) ? (
          <DiaryLogPanel venueId={venue.id} venueName={venue.name} restaurant={venue.kind === "restaurant"} />
        ) : null}
        {/* Visit Report peek: newest accounts only. The full composer stays on
            Lore (VenueStoryTab), so Overview never grows a second rating
            system. */}
        <VisitReportPanel
          venueId={venue.id}
          venueName={venue.name}
          mode="peek"
          active={tab === "overview"}
          onOpenFull={onOpenVisitReports}
        />
        <SaveToListControl
          venueId={venue.id}
          venueName={venue.name}
          venueKind={venue.kind}
          open={promptSlot.owner === "list"}
          onOpenChange={(open) => promptSlot.claim(open ? "list" : null)}
        />
        <SaveForNightButton
          key={venue.id}
          venueId={venue.id}
          venueName={venue.name}
          active={promptSlot.allows("night")}
          onActivate={() => promptSlot.claim("night")}
        />
        {/* Quest chips show supporting profile progress, not a primary
            decision about this venue. */}
        <NextBadgeChips />
      </OverviewFold>
    </div>
    </>
  );
}
