"use client";

// Tonight, in the order of the agreed design (issue #3913): your plan, the
// door to a new one, the cheapest pints, getting home, then what's on. What's
// on reads the What's-On spine (/api/whats-on) and the Out lane, the same
// source as the map's Tonight lane, so the two never disagree.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  CalendarClock,
  ChevronDown,
  ExternalLink,
  Footprints,
  LocateFixed,
  MapPin,
  Moon,
  TrainFront,
  Tv,
  X,
} from "lucide-react";

import MusicTonightLane from "@/components/discovery/MusicTonightLane";
import SiteNav from "@/components/nav/SiteNav";
import PriceBadge from "@/components/PriceBadge";
import { ReadyButton } from "@/components/ui/ready-button";
import Screen from "@/components/ui/screen";
import type { WhatsOnTonight } from "@/components/map/useWhatsOnTonight";
import { usePublicTonightListings } from "@/components/out/usePublicTonightListings";
import { FootballDataCredit } from "@/components/out/FootballDataCredit";
import { SourceCredit } from "@/components/out/SourceCredit";
import NewSinceMarker from "@/components/seen/NewSinceMarker";
import { useNewSinceLastLook } from "@/lib/seenSinceLastLook";
import TonightListingTimes, { useTonightListingsClock } from "./TonightListingTimes";
import TonightEventsPintBefore from "./TonightEventsPintBefore";
import TonightCheapPints from "./TonightCheapPints";
import TonightGoing from "./TonightGoing";
import TonightListingsNotice from "./TonightListingsNotice";
import TonightGetHomeStrip from "./TonightGetHomeStrip";
import TonightPlans from "./TonightPlans";
import TonightEventsFeed from "./TonightEventsFeed";
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import { compactDealAnchor, type CompactNightArea } from "@/lib/nightAreaGeometry";
import { trackEvent } from "@/lib/analytics";
import {
  LOCATION_FINDING_LABEL,
  LOCATION_FINDING_STATUS,
  LOCATION_REMOVE_LABEL,
  LOCATION_RETRY_LABEL,
  LOCATION_SHARE_LABEL,
  LOCATION_UNAVAILABLE_STATUS,
  locationDisclosureLines,
} from "@/lib/locationDisclosure";
import {
  resolveTonightNear,
  tonightLocalityBasis,
  walkLabel,
  walkMinutes,
} from "@/lib/tonight";
import {
  acceptTonightVenue,
  tonightAcceptanceFamilyKey,
  type TonightAcceptanceError,
} from "@/lib/tonightAcceptance";
import {
  TonightRowAccept,
  type TonightRowEvidence,
} from "@/app/tonight/TonightRowAccept";
import { VENUE_ACCEPTANCE_STORAGE_ERROR } from "@/lib/venueAcceptance";
import {
  readRememberedArea,
  rememberedPatchId,
  type RememberedArea,
} from "@/lib/nightPatches";
import { dealDigestNote } from "@/lib/dealsDigest";
import { orderDealsInPlace } from "@/lib/dealsHonestyCore";
import { withoutTonightChainRows } from "@/lib/tonightChainLanes";
import { groupTonightListings } from "@/lib/tonightListGrouping";
import {
  TONIGHT_CACHED_LISTINGS_LINE,
  tonightAcceptedVenueId,
  tonightLedeComposition,
  tonightListingLanes,
  tonightEmptyLead,
  tonightHeldRowCount,
  tonightListingsNoteLine,
  tonightNoteOffersRetry,
  tonightPaintStatus,
  tonightPicksState,
  tonightRetryLanes,
  tonightRowLinks,
} from "@/lib/tonightOutListings";
import type { LoadWhatsOnResult } from "@/lib/whatsOnStore";
import type { TonightOutAnswer } from "@/lib/tonightOutListings";
import type { TonightCheapPint } from "@/lib/tonightCheapPints";
import type { TonightGoing as TonightGoingLists } from "@/lib/tonightGoing";
import type { PicksContext } from "@/lib/picksState";
import { parsePlanOccasionIdFromSearch } from "@/lib/planOccasion";
import { EMPTY_KIND_OBSERVED_AT, londonServiceDayBounds, musicLaneRows, whatsOnBarePriceGbp, type WhatsOnKind, type WhatsOnRow } from "@/lib/whatsOn";
import {
  laneKindFacets,
  WHATS_ON_KIND_META,
} from "@/lib/whatsOnBadges";

import "./tonight.css";
import "./tonightDedup.css";
import "./tonightVibes.css";

const LOCATION_SURFACE = "tonight-walk-and-last-train" as const;

type Origin = { lat: number; lng: number };
type LocationStatus = "idle" | "requesting" | "unavailable";

function locationButtonLabel(status: LocationStatus): string {
  if (status === "requesting") return LOCATION_FINDING_LABEL;
  if (status === "unavailable") return LOCATION_RETRY_LABEL;
  return LOCATION_SHARE_LABEL[LOCATION_SURFACE];
}

const EMPTY_SERVER_ROWS: WhatsOnRow[] = [];

function initialWhatsOnView(answer: LoadWhatsOnResult | null): Pick<
  WhatsOnTonight, "rows" | "status" | "kindObservedAt"
> {
  const rows = answer?.rows ?? EMPTY_SERVER_ROWS;
  return {
    rows,
    status: answer?.readStatus === "ready" ? rows.length > 0 ? "ready" : "empty" : "error",
    kindObservedAt: answer?.kindObservedAt ?? EMPTY_KIND_OBSERVED_AT,
  };
}

type InitialListings = {
  whatsOn: LoadWhatsOnResult | null;
  out: TonightOutAnswer;
  renderedAt: number;
};

function useInitialListings(
  seed: InitialListings | undefined,
  liveWhatsOn: WhatsOnTonight,
  liveOut: TonightOutAnswer,
) {
  const [initial, setInitial] = useState(seed ?? null);
  useEffect(() => {
    if (liveWhatsOn.status === "idle" || liveOut.pending) return;
    void Promise.resolve().then(() => setInitial(null));
  }, [liveWhatsOn.status, liveOut.pending]);
  const clearInitial = useCallback(() => setInitial(null), []);
  const holdWhatsOn = liveWhatsOn.status === "error" || (liveWhatsOn.status === "idle" && liveWhatsOn.rows.length === 0);
  const holdOut = liveOut.failed || liveOut.pending;
  const currentSeed = useMemo(() => {
    if (!seed || initial || (!holdWhatsOn && !holdOut)) return null;
    // eslint-disable-next-line react-hooks/purity -- the browser read settled on this clock
    const now = Date.now();
    return londonServiceDayBounds(seed.renderedAt).start === londonServiceDayBounds(now).start ? seed : null;
  }, [seed, initial, holdWhatsOn, holdOut]);
  const heldWhatsOn = initial?.whatsOn ?? (
    holdWhatsOn && currentSeed?.whatsOn?.readStatus === "ready" && currentSeed.whatsOn.rows.length > 0
      ? currentSeed.whatsOn
      : null
  );
  const heldOut = holdOut ? currentSeed?.out : null;
  return {
    whatsOn: initial || heldWhatsOn ? initialWhatsOnView(heldWhatsOn) : liveWhatsOn,
    whatsOnStatus: initial ? initialWhatsOnView(initial.whatsOn).status : liveWhatsOn.status,
    out: initial?.out ?? (heldOut ? { ...liveOut, body: heldOut.body } : liveOut),
    cachedWhatsOn: heldWhatsOn !== null,
    cachedOut: initial !== null || heldOut != null,
    renderedAt: initial?.renderedAt,
    clearInitial,
  };
}


export default function TonightClient({
  dateLabel,
  sunsetLabel = null,
  cheapPints,
  going = null,
  crawls = [],
  initialListings,
  nightAreas,
  mapSelectableVenueIds,
}: {
  /** "Saturday 5 Dec", on the London clock the page was prepared on. */
  dateLabel?: string;
  /** "3:53 pm", computed for central London, or null when it cannot be. */
  sunsetLabel?: string | null;
  /** Cheapest listed pints in London. */
  cheapPints?: readonly TonightCheapPint[];
  /** Busy and Quiet from real drinker logs, or null when too thin to rank. */
  going?: TonightGoingLists;
  /** Curated and historic London crawls to browse and join. */
  crawls?: readonly CuratedCrawl[];
  initialListings?: InitialListings;
  nightAreas?: readonly CompactNightArea[];
  /** Eager-shard venue ids the map can open via `?sel=`, or null when unreadable. */
  mapSelectableVenueIds?: readonly string[] | null;
}) {
  const [activeKind, setActiveKind] = useState<WhatsOnKind | null>(null);
  const [origin, setOrigin] = useState<Origin | null>(null);
  // The area the viewer last chose anywhere in the app, written by the map's
  // Near me. Read in an effect: localStorage is browser-only and the first
  // paint must match SSR.
  const [remembered, setRemembered] = useState<RememberedArea | null>(null);
  const [occasion, setOccasion] = useState<string | null>(null);
  const [locationStatus, setLocationStatus] = useState<LocationStatus>("idle");
  const [acceptanceError, setAcceptanceError] = useState<TonightAcceptanceError | null>(null);

  useEffect(() => {
    trackEvent("tonight_screen_view");
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setRemembered(readRememberedArea());
      setOccasion(parsePlanOccasionIdFromSearch(window.location.search));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Real position wins; else the remembered patch's heart; else store order,
  // the same answer the map's Near me gives.
  const router = useRouter();
  const tonightNear = resolveTonightNear(origin, remembered);
  const { whatsOn: liveWhatsOn, out: liveOut } = usePublicTonightListings(tonightNear?.near);
  const initialAnswer = useInitialListings(initialListings, liveWhatsOn, liveOut);
  const { rows, status: paintLaneStatus } = initialAnswer.whatsOn;
  const { whatsOnStatus: status, cachedWhatsOn, cachedOut, renderedAt, clearInitial } = initialAnswer;
  const listingsAt = useTonightListingsClock(rows, initialAnswer.out.body?.events, renderedAt);
  const { retry } = liveWhatsOn;
  const { retry: retryOut } = liveOut;
  const {
    body: outBody, failed: outFailed, pending: outPending,
  }: TonightOutAnswer = initialAnswer.out;
  const selectableVenueIds = useMemo(
    () => {
      if (mapSelectableVenueIds === undefined) return undefined;
      if (mapSelectableVenueIds === null) return null;
      return new Set(mapSelectableVenueIds);
    },
    [mapSelectableVenueIds],
  );
  const outAnswer = useMemo(
    () => ({ body: outBody, failed: outFailed, pending: outPending }),
    [outBody, outFailed, outPending],
  );
  const paintStatus = tonightPaintStatus(paintLaneStatus, tonightHeldRowCount(rows, outAnswer));
  const { listingRows, primaryListingRows, listingsStatus, outEvents } = useMemo(() => {
    // Both listing reads use the same instant when an offer opens or closes.
    // eslint-disable-next-line react-hooks/purity -- deliberate clock read
    const now = listingsAt ?? Date.now();
    return tonightLedeComposition(rows, outAnswer, paintStatus, now, selectableVenueIds);
  }, [rows, paintStatus, outAnswer, selectableVenueIds, listingsAt]);
  const cachedRows = useMemo(() => new Set([
    ...(cachedWhatsOn ? rows.filter((row) => row.kind !== "deal") : []),
    ...(cachedOut ? outBody?.events.filter((row) => row.kind !== "deal") ?? [] : []),
  ]), [cachedWhatsOn, rows, cachedOut, outBody]);
  const retryLanes = tonightRetryLanes(status, outAnswer);
  const retryWhatsOnLane = retryLanes.whatsOn;
  const retryOutLane = retryLanes.out;
  const retryListings = useCallback(() => {
    clearInitial();
    if (retryWhatsOnLane) retry();
    if (retryOutLane) retryOut();
  }, [retryWhatsOnLane, retryOutLane, retry, retryOut, clearInitial]);

  // Explicit acceptance: only "Keep this venue" reaches here. Opening a
  // listing stays browse-only. Storage failure stays on Tonight, reports the
  // error, and emits nothing.
  const acceptVenue = useCallback(
    (venueId: string, familyKey: string, evidence: TonightRowEvidence) => {
      const result = acceptTonightVenue({
        venueId,
        area: remembered,
        startsAt: evidence.startsAt ?? null,
        observedAt: evidence.observedAt,
        evidenceKind: evidence.kind,
        fallbackCityId: "london",
      });
      if (!result.accepted || !result.telemetry) {
        setAcceptanceError({ venueId, familyKey, message: VENUE_ACCEPTANCE_STORAGE_ERROR });
        return;
      }
      setAcceptanceError(null);
      trackEvent("venue_accepted", result.telemetry);
      router.push<string>(result.href);
    },
    [remembered, router],
  );

  const requestLocation = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setLocationStatus("unavailable");
      return;
    }
    setLocationStatus("requesting");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude, longitude } = pos.coords;
        setOrigin({ lat: latitude, lng: longitude });
        setLocationStatus("idle");
      },
      () => setLocationStatus("unavailable"),
      { enableHighAccuracy: false, maximumAge: 300_000, timeout: 8_000 },
    );
  }, []);

  const clearLocation = useCallback(() => {
    setOrigin(null);
    setLocationStatus("idle");
  }, []);

  // One card per offer family, nearest venue first, the rest behind a
  // "Same deal at N pubs" expander. Deals order among themselves from the
  // centre of the viewer's nearest area, never their own fix.
  const dealAnchor = useMemo(
    () => compactDealAnchor(nightAreas, tonightNear?.near),
    [tonightNear, nightAreas],
  );
  const groupedAll = useMemo(() => {
    const groups = groupTonightListings(primaryListingRows, tonightNear?.near ?? null);
    return orderDealsInPlace(groups, (group) => group.row, dealAnchor);
  }, [primaryListingRows, tonightNear, dealAnchor]);
  const grouped = useMemo(
    () => (activeKind ? groupedAll.filter((g) => g.row.kind === activeKind) : groupedAll),
    [groupedAll, activeKind],
  );
  const facets = useMemo(() => laneKindFacets(groupedAll.map((g) => g.row)), [groupedAll]);
  const musicRows = useMemo(
    () => withoutTonightChainRows(groupTonightListings(listingRows, tonightNear?.near ?? null).map((group) => group.row)),
    [listingRows, tonightNear],
  );
  const musicCount = useMemo(() => musicLaneRows(musicRows).length, [musicRows]);
  const ready = listingsStatus === "ready";
  const groupedIds = useMemo(
    () => grouped.map((group) => [group.row.id, ...group.alternates.map((alt) => alt.id)]),
    [grouped],
  );
  const newSinceLastLook = useNewSinceLastLook("tonight", groupedIds, ready);
  const picksContext = useMemo<PicksContext>(
    () => ({
      patchId: rememberedPatchId(remembered),
      occasion,
    }),
    [remembered, occasion],
  );
  const listingsNote = tonightListingsNoteLine(status, outAnswer, selectableVenueIds);
  const noteOffersRetry = tonightNoteOffersRetry(status, outAnswer, selectableVenueIds);
  const listingsState = useMemo(
    () =>
      tonightPicksState({
        visibleCount: primaryListingRows.length,
        whatsOn: status,
        out: outAnswer,
        listingsStatus,
        note: listingsNote,
        retryLanes,
      }),
    [
      primaryListingRows.length,
      status,
      outAnswer,
      listingsStatus,
      listingsNote,
      retryLanes,
    ],
  );
  // Which read a row came from decides how keeping it is recorded.
  const rowEvidence = useMemo(() => {
    const fromOut = new Set(
      tonightListingLanes(primaryListingRows, outEvents).outRows,
    );
    return (row: WhatsOnRow): TonightRowEvidence => ({
      observedAt: row.observedAt,
      startsAt: row.kind === "deal" ? undefined : row.startsAt,
      kind: fromOut.has(row) ? "out-listing" : "whats-on",
    });
  }, [primaryListingRows, outEvents]);
  const localityBasis = tonightLocalityBasis(origin != null, tonightNear);

  return (
    <main
      id="main"
      className="tonightPage"
      data-testid="tonight-screen"
      data-listings-status={listingsStatus}
      data-picks-state={listingsState.kind}
    >
      <SiteNav active="tonight" />

      <Screen
        as="div"
        className="tonightColumn"
        title="Tonight in London"
        titleId="tonight-title"
        lede={dateLabel ? `${dateLabel}.` : undefined}
        answer={
          <div className="tonightNightChips">
            {sunsetLabel ? (
              <span className="tonightNightChip">
                <Moon size={14} aria-hidden="true" />
                Sunset {sunsetLabel}
              </span>
            ) : null}
            <a className="tonightNightChip pressable" href="#tonight-home">
              <TrainFront size={14} aria-hidden="true" />
              Last train home
            </a>
            <Link href="/plan" prefetch={false} className="tonightNightChip tonightHostChip pressable">
              Host a crawl <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
        }
      >
      <TonightPlans />
      <TonightGoing going={going} />
      <TonightCheapPints rows={cheapPints} />

      <section className="tonightSection tonightHome" id="tonight-home" aria-labelledby="tonight-home-title">
        <h2 className="tonightSectionTitle" id="tonight-home-title">Getting home</h2>
        <div className="tonightHomeCard">
          <TrainFront size={20} aria-hidden="true" className="tonightHomeIcon" />
          <div className="tonightHomeBody">
            {origin ? (
              <TonightGetHomeStrip origin={origin} />
            ) : (
              <>
                <p className="tonightHomeTitle">Last train</p>
                {/* The disclosure is lib/locationDisclosure's, so the prompt,
                    /privacy and Today's own ask cannot drift apart. */}
                {locationDisclosureLines(LOCATION_SURFACE).map((line) => (
                  <p className="tonightHomeCopy" key={line}>{line}</p>
                ))}
              </>
            )}
            {origin ? (
              <ReadyButton type="button" className="tonightLocationButton" onClick={clearLocation}>
                <X size={16} aria-hidden="true" />
                {LOCATION_REMOVE_LABEL}
              </ReadyButton>
            ) : (
              <ReadyButton
                type="button"
                className="tonightLocationButton"
                onClick={requestLocation}
                disabled={locationStatus === "requesting"}
              >
                <LocateFixed size={16} aria-hidden="true" />
                {locationButtonLabel(locationStatus)}
              </ReadyButton>
            )}
            <span className="tonightSrOnly" role="status" aria-live="polite">
              {locationStatus === "requesting"
                ? LOCATION_FINDING_STATUS
                : locationStatus === "unavailable"
                  ? LOCATION_UNAVAILABLE_STATUS
                  : origin
                    ? "Walk times are now shown."
                    : ""}
            </span>
          </div>
        </div>
      </section>

      <section className="tonightSection tonightWhatsOn" id="tonight-events" tabIndex={-1} aria-labelledby="tonight-whats-on-title">
      <h2 className="tonightSectionTitle" id="tonight-whats-on-title">What&rsquo;s on in London</h2>
      <TonightListingsNotice
        state={listingsState}
        note={listingsNote}
        noteOffersRetry={noteOffersRetry}
        emptyLead={tonightEmptyLead(status, outAnswer, cheapPints?.length ?? 0, musicCount)}
        heldRowCount={primaryListingRows.length}
        context={picksContext}
        onRetry={retryListings}
      />

      {ready ? (
        <>
          {facets.length > 1 ? (
            <div
              className="tonightFilters"
              role="group"
              aria-label="Filter tonight by kind"
            >
              <ReadyButton
                type="button"
                className="tonightChip"
                data-active={activeKind === null}
                aria-pressed={activeKind === null}
                onClick={() => setActiveKind(null)}
              >
                All
                {activeKind === null ? (
                  <span className="tonightChipCount">{groupedAll.length}</span>
                ) : null}
              </ReadyButton>
              {facets.map((facet) => (
                <ReadyButton
                  key={facet.kind}
                  type="button"
                  className="tonightChip"
                  data-active={activeKind === facet.kind}
                  data-kind={facet.kind}
                  aria-pressed={activeKind === facet.kind}
                  onClick={() => {
                    setActiveKind(facet.kind);
                    trackEvent("tonight_filter_select", { kind: facet.kind });
                  }}
                >
                  {facet.label}
                  {activeKind === null || activeKind === facet.kind ? (
                    <span className="tonightChipCount">
                      {activeKind === null ? facet.count : grouped.length}
                    </span>
                  ) : null}
                </ReadyButton>
              ))}
            </div>
          ) : null}

          <ul id="tonight-list" className="tonightList" data-testid="tonight-list">
            {grouped.map((group, groupIndex) => {
              const row = group.row;
              const { primary: link, mapHref } = tonightRowLinks(
                row,
                selectableVenueIds,
              );
              const venueId = tonightAcceptedVenueId(row, selectableVenueIds);
              const meta = WHATS_ON_KIND_META[row.kind];
              const walk =
                typeof row.lat === "number" && typeof row.lng === "number"
                  ? walkLabel(walkMinutes(origin, { lat: row.lat, lng: row.lng }))
                  : null;
              const KindIcon = row.kind === "sport" ? Tv : CalendarClock;
              const barePrice = whatsOnBarePriceGbp(row);
              const RowInner = (
                <>
                  <div className="tonightRowMeta">
                    <span className="tonightRowKind" data-kind={row.kind}>
                      <KindIcon size={14} aria-hidden="true" />
                      {meta.label}
                    </span>
                    {newSinceLastLook[groupIndex] ? <NewSinceMarker /> : null}
                    {/* A listing's figure is a deal's or a meal's, never a
                        pint's, so its badge stays neutral: a band is a claim
                        about a pint alone (lib/priceBand.ts). */}
                    {barePrice !== null ? (
                      <PriceBadge className="tonightRowPrice">
                        £{barePrice.toFixed(2)}
                      </PriceBadge>
                    ) : null}
                  </div>
                  <h2 className="tonightRowTitle">{row.title}</h2>
                  <p className="tonightRowPlace">
                    <MapPin size={14} aria-hidden="true" />
                    <span>{row.placeName}</span>
                  </p>
                  <div className="tonightRowFacts">
                    <TonightListingTimes row={row} now={listingsAt} />
                    {walk ? (
                      <span className="tonightRowWalk">
                        <Footprints size={14} aria-hidden="true" />
                        {walk}
                      </span>
                    ) : null}
                  </div>
                  {cachedRows.has(row) ? <p className="tonightRowListingAge">{TONIGHT_CACHED_LISTINGS_LINE}</p> : null}
                  {link ? (
                    <span className="tonightRowCta">
                      {link.external ? (
                        <>
                          View listing
                          <ExternalLink size={14} aria-hidden="true" />
                        </>
                      ) : (
                        <>
                          Open on map
                          <ArrowRight size={14} aria-hidden="true" />
                        </>
                      )}
                    </span>
                  ) : null}
                </>
              );
              return (
                <li
                  key={row.id}
                  className="tonightRow"
                  data-kind={row.kind}
                  data-testid="tonight-row"
                >
                  {link ? (
                    link.external ? (
                      <a
                        className="tonightRowLink pressable"
                        href={link.href}
                        target="_blank"
                        rel="noreferrer noopener"
                        onClick={() => trackEvent("tonight_result_opened", { kind: row.kind, localityBasis })}
                      >
                        {RowInner}
                      </a>
                    ) : (
                      <Link<string> prefetch={false}
                        className="tonightRowLink pressable"
                        href={link.href}
                        onClick={() => trackEvent("tonight_result_opened", { kind: row.kind, localityBasis })}
                      >
                        {RowInner}
                      </Link>
                    )
                  ) : (
                    <div className="tonightRowLink">{RowInner}</div>
                  )}
                  <SourceCredit source={row.source} />
                  <FootballDataCredit rowId={row.id} />
                  {mapHref ? (
                    <Link<string> prefetch={false}
                      className="tonightRowMapLink pressable"
                      href={mapHref}
                      onClick={() => trackEvent("tonight_result_opened", { kind: row.kind, localityBasis })}
                    >
                      Open on map
                      <ArrowRight size={14} aria-hidden="true" />
                    </Link>
                  ) : null}
                  {/* Explicit acceptance stays distinct from the browse tap. */}
                  {venueId ? (
                    <TonightRowAccept
                      venueId={venueId}
                      familyKey={tonightAcceptanceFamilyKey(row)}
                      evidence={rowEvidence(row)}
                      placeName={row.placeName}
                      className="tonightRowAccept"
                      label="Keep this venue"
                      acceptanceError={acceptanceError}
                      onAccept={acceptVenue}
                    />
                  ) : null}
                  {group.venueCount > 1 ? (
                    <details className="tonightRowMore">
                      <summary className="tonightRowMoreToggle">
                        <ChevronDown
                          size={14}
                          aria-hidden="true"
                          className="tonightRowMoreChevron"
                        />
                        {dealDigestNote(group.venueCount)}
                      </summary>
                      <ul className="tonightRowMoreList">
                        {group.alternates.map((alt) => {
                          const altLink = tonightRowLinks(alt, selectableVenueIds).primary;
                          const altVenueId = tonightAcceptedVenueId(alt, selectableVenueIds);
                          const altWalk =
                            typeof alt.lat === "number" && typeof alt.lng === "number"
                              ? walkLabel(walkMinutes(origin, { lat: alt.lat, lng: alt.lng }))
                              : null;
                          const altPlace = (
                            <span className="tonightRowMorePlace">
                              <MapPin size={14} aria-hidden="true" />
                              {alt.placeName}
                            </span>
                          );
                          return (
                            <li key={alt.id} className="tonightRowMoreItem">
                              {altLink ? (
                                altLink.external ? (
                                  <a
                                    className="tonightRowMoreLink pressable"
                                    href={altLink.href}
                                    target="_blank"
                                    rel="noreferrer noopener"
                                  >
                                    {altPlace}
                                    {altWalk ? (
                                      <span className="tonightRowMoreWalk">{altWalk}</span>
                                    ) : null}
                                  </a>
                                ) : (
                                  <Link<string> prefetch={false} className="tonightRowMoreLink pressable" href={altLink.href}>
                                    {altPlace}
                                    {altWalk ? (
                                      <span className="tonightRowMoreWalk">{altWalk}</span>
                                    ) : null}
                                  </Link>
                                )
                              ) : (
                                <span className="tonightRowMoreLink">
                                  {altPlace}
                                  {altWalk ? (
                                    <span className="tonightRowMoreWalk">{altWalk}</span>
                                  ) : null}
                                </span>
                              )}
                              {altVenueId ? (
                                <TonightRowAccept
                                  venueId={altVenueId}
                                  familyKey={tonightAcceptanceFamilyKey(alt)}
                                  evidence={rowEvidence(alt)}
                                  placeName={alt.placeName}
                                  className="tonightRowMoreAccept"
                                  label="Keep"
                                  acceptanceError={acceptanceError}
                                  onAccept={acceptVenue}
                                />
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    </details>
                  ) : null}
                </li>
              );
            })}
          </ul>

          {grouped.length === 0 ? (
            <p className="tonightStatus" role="status">
              No {activeKind ? WHATS_ON_KIND_META[activeKind].label.toLowerCase() : "matching"}{" "}
              listings tonight.{" "}
              <ReadyButton
                type="button"
                className="tonightInlineReset"
                onClick={() => setActiveKind(null)}
              >
                Show all
              </ReadyButton>
            </p>
          ) : null}
        </>
      ) : null}

      <MusicTonightLane rows={musicRows} cachedRows={cachedRows} />
      <TonightEventsPintBefore rows={listingRows} />
      </section>
      <TonightEventsFeed crawls={crawls} />
      </Screen>
    </main>
  );
}
