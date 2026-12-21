"use client";

import { ReadyButton } from "@/components/ui/ready-button";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import PriceBadge from "@/components/PriceBadge";
import { samePathWithQuery } from "@/lib/appLink";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, Footprints, LocateFixed, MapPin } from "lucide-react";

import { trackEvent } from "@/lib/analytics";
import type { NearAnswerSource } from "@/lib/analyticsEvents";
import { CITIES, DEFAULT_CITY_ID, enabledCityContainingPoint, type CityId } from "@/lib/cities";
import { mapHrefForCity } from "@/lib/cityPreference";
import { nearMePlace, OUTSIDE_UK_COPY, type NearMePlace } from "@/lib/nearMePlace";
import { nearPriceTrustObservedAt } from "@/lib/nearPriceTrust";
import { formatPrice } from "@/lib/venues";
import { acceptNearVenue, VENUE_ACCEPTANCE_STORAGE_ERROR, type RawAcceptedArea } from "@/lib/venueAcceptance";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { loadSlimVenuesForCityResult } from "@/lib/venuesSlim";
import {
  boroughsWithPrices,
  cheapestGuinnessNearby,
  formatNearDistance,
  NEAR_GUINNESS_HREF,
  nearGuinnessLine,
  type NearGuinnessAnswer,
  type NearGuinnessPrice,
  withoutWalkTimes,
  nearMeAnswerHeadline,
  nearSavingLine,
  nearestListedPub,
  rankBoroughCheapest,
  rankNearMe,
  type NearMeAnswer,
  type NearMeCard,
  type NearMeScope,
  type NearestPub,
  type PricedPoint,
} from "@/lib/nearMeAnswer";
import type { NearestPubPrice } from "@/lib/nearestPubPrice";
import {
  CENTRAL_PATCH,
  NIGHT_PATCHES,
  readRememberedArea,
  resolveNightPatch,
  writeRememberedArea,
  type NightPatch,
} from "@/lib/nightPatches";
import { nearestSupportedPatch, type NearestPatch } from "@/lib/areaDemand";
import { nearAnswerReadyProps, nearVenueOpenedProps } from "@/lib/nearAnalytics";
import {
  derivePatchCapabilities,
  derivePatchProfile,
  patchIsLimited,
  patchTierLabel,
  summarisePatchEvidence,
  type PatchCapabilityProfile,
} from "@/lib/patchCapabilities";
import UnsupportedAreaPreview from "@/components/coverage/UnsupportedAreaPreview";
import {
  useNearPriceTrust,
  type NearPriceTrustView,
} from "@/components/nearme/useNearPriceTrust";
import NearPriceEvidencePanel from "@/components/nearme/NearPriceEvidencePanel";
import NearCheapestAnything from "@/components/nearme/NearCheapestAnything";
import NearMeEmptyAnswer, { NearMeFilterNote, type NearMeFilterView, type PressHandler } from "@/components/nearme/NearMeEmptyAnswer";
import { useAnswerHandoff } from "@/components/nearme/useAnswerHandoff";
import { useNearMeLocate, type NearMeHostLocate, type NearMeUpdate } from "@/components/nearme/useNearMeLocate";
import NearMeUpdateButton, { NearMeUpdateNote, nearMeUpdateLine } from "@/components/nearme/NearMeUpdateButton";
import {
  nearGuinnessRows,
  type NearDrinkLanes,
  type NearDrinkPoint,
} from "@/lib/nearCheapestAnything";
import SharePintButton from "@/components/share/SharePintButton";
import { nearTopPintShare } from "@/lib/venuePintShare";
import { markPriceAnswerMoment } from "@/lib/priceAnswerMoment";
import Screen from "@/components/ui/screen";
import DataCreditsLink from "@/components/legal/DataCreditsLink";

import "./nearMeNow.css";

type LocateState = "idle" | "requesting" | "ready" | "denied" | "unavailable";

/** Why we're answering from a patch instead of the viewer's own spot. */
type PatchReason = "denied" | "unavailable" | "none" | null;
/** The ask a retry re-runs, recorded by whichever answer path served it. */
type RetryTarget =
  | { kind: "patch"; patch: NightPatch; reason: PatchReason; source: NearAnswerSource }
  | { kind: "borough"; name: string; source: NearAnswerSource }
  | { kind: "location"; lat: number; lng: number };

export type NearMeNowProps = {
  cityId?: CityId | string;
  /**
   * Map context: select the venue in place instead of navigating away. When
   * omitted (landing / /near), a card opens the pub on the map (`?sel=`), which
   * both shows its sheet and centres the map there.
   */
  onSelectVenue?: (id: string) => void;
  /** "Open the full map" target. Defaults to the city map href. */
  mapHref?: string;
  /** Request geolocation as soon as the surface mounts (landing hero / /near). */
  autoLocate?: boolean;
  /**
   * Map mode supplies filtered pubs, including those without a price.
   * A new array refreshes the current answer without fetching the city index.
   */
  venues?: PricedPoint[];
  /**
   * Map mode: the same scope that selects the map's cheapest pint (lib/cheapestPintScope.ts).
   * If supplied, this is the only source for the price list. A new function
   * makes the sheet answer again. It must not reject.
   */
  loadPints?: () => Promise<PricedPoint[] | null>;
  /** Map mode: the nearest pub's price for the drink in view, or null when it has none. */
  priceForNearest?: (id: string, listedGbp?: number) => NearestPubPrice | null;
  /** `/near` only: the reader stands in another of our cities, so the page answers from that city's list. */
  onOtherCity?: (cityId: CityId, at: { lat: number; lng: number }) => void;
  /** Map mode: the reader stands outside our cities, so the answer says that we do not cover the place yet. */
  uncovered?: boolean;
  /** Map mode: told which pubs the price list names. A failed read that names none is not told. */
  onListed?: (ids: readonly string[]) => void;
  /**
   * Map mode: set while the map's filters hide pubs. A short or empty list then
   * names the filters, because it says nothing about how many pubs we hold.
   */
  filter?: NearMeFilterView | null;
  /**
   * Map mode: a location the caller already resolved (the map's Near-me
   * geolocation), so the sheet answers immediately without a second prompt.
   */
  initialLocation?: { lat: number; lng: number } | null;
  /** Map mode: the map's own Near me request, so "Update location" moves the map as well. */
  hostLocate?: NearMeHostLocate;
  /** Map mode: whether the map holds every pub this near. A farther "nearest" pub would be a guess. */
  pubsLoadedWithin?: (lat: number, lng: number, km: number) => boolean;
  /**
   * Shareable `/near?patch=soho` entry: answer from that patch centre without
   * prompting for geolocation. Invalid ids are ignored.
   */
  initialPatchId?: string | null;
  /** When true, patch picks rewrite `?patch=` on the current path. */
  syncPatchToUrl?: boolean;
  /** `/near` enables explicit acceptance. Embedded Map answers stay browse-only. */
  allowVenueAcceptance?: boolean;
  /**
   * The host already prints this answer's heading, so print the headline as a
   * plain line instead. The map's near-me sheet is the case: its chrome header
   * carries the sheet's one heading and the dialog's accessible name, and a
   * second heading right under it read as the title twice.
   */
  titledByHost?: boolean;
  /** `/near` only: load bounded baseline publisher evidence for answer rows. */
  showPriceTrust?: boolean;
  /**
   * `/near` only: listed Guinness rows for the one "Cheapest Guinness within
   * 15 minutes" line (launch review B3). Absent in the map's sheet.
   */
  guinnessPrices?: readonly NearGuinnessPrice[];
  /**
   * `/near` only: the listed wine, cola, coffee and alcohol-free rows behind
   * the Cheapest anything chips (lib/nearCheapestAnything.server.ts). Absent
   * in the map's sheet, which shows no chip row.
   */
  drinkLanes?: NearDrinkLanes;
};

/** What the Cheapest anything chips rank from: the answer's own centre. */
type NearDrinksView = {
  centre: { lat: number; lng: number };
  venues: readonly NearDrinkPoint[];
  lanes: NearDrinkLanes;
};

/** The answer's headline, as a heading of its own or the host's plain line. */
function AnswerHeadline({
  text,
  titledByHost,
}: {
  text: string;
  titledByHost: boolean;
}) {
  return titledByHost ? (
    <p className="nmnHeadline">{text}</p>
  ) : (
    <h2>{text}</h2>
  );
}

// The /near heading. It names only what the listed prices guarantee (listed,
// near you, cheapest first), which __tests__/localityTruthCopy.test.ts pins,
// so the launch table's shorter line is not swapped in.
function nearIntroLede(): string {
  return "Compare listed pint prices near you, cheapest first.";
}

/** What a screen reader hears when an answer replaces a pressed button. An empty filtered answer speaks for itself. */
function landedHeadline(
  count: number, at: Pick<Parameters<typeof nearMeAnswerHeadline>[0], "scope" | "borough" | "patchLabel">,
  areaLabel: string | null, filter: NearMeFilterView | null, unread: boolean,
): string {
  if (count > 0) return nearMeAnswerHeadline({ ...at, loadedOnly: filter?.loadedOnly, unchecked: Boolean(filter?.read) });
  return filter || unread ? "" : `No recent pint prices to show ${areaLabel ? `around ${areaLabel}` : "near you"}`;
}

/** The active browse area as an acceptance area, or null for a located answer. */
function rawAcceptArea(patch: NightPatch | null, borough: string | null): RawAcceptedArea {
  if (patch) return { kind: "night-patch", id: patch.id };
  if (borough) return { kind: "borough", name: borough };
  return null;
}

/** City to record when the venue id itself does not resolve to a known city. */
function resolveFallbackCityId(cityId: CityId | string): CityId {
  return typeof cityId === "string" && Object.hasOwn(CITIES, cityId)
    ? (cityId as CityId)
    : DEFAULT_CITY_ID;
}

/**
 * The answer's cards plus, on the full Near surface, one explicit acceptance
 * action per Venue. Embedded Map answers keep their compact browse-only rows.
 */
function AnswerCards({
  cards,
  onOpen,
  onAccept,
  accept,
  receipt,
  priceTrust,
  guinness = null,
  drinks = null,
}: {
  cards: NearMeCard[];
  onOpen: (id: string) => void;
  onAccept: (id: string) => void;
  accept: boolean;
  receipt: string | null;
  priceTrust?: NearPriceTrustView;
  guinness?: NearGuinnessAnswer | null;
  drinks?: NearDrinksView | null;
}) {
  const guinnessLine = cards.length > 0 ? <NearGuinnessLine answer={guinness} /> : null;
  return (
    <>
      {accept && receipt && cards.length > 0 ? (
        <p className="nmnAcceptReceipt">{receipt}</p>
      ) : null}
      {accept && cards.length > 0 ? (
        <NearPriceEvidencePanel cards={cards} enabled />
      ) : null}
      <NearMeCardList
        cards={cards}
        onOpen={onOpen}
        onAccept={accept ? onAccept : undefined}
        priceTrust={priceTrust}
      />
      {cards.length > 0 && drinks ? (
        <NearCheapestAnything
          centre={drinks.centre} venues={drinks.venues} lanes={drinks.lanes}
          guinnessLine={guinnessLine}
        />
      ) : guinnessLine}
    </>
  );
}

/**
 * The Guinness lane's one line, linked to the governed brand page. With no
 * listed Guinness in reach it prints nothing at all, never "Unknown".
 */
export function NearGuinnessLine({ answer }: { answer: NearGuinnessAnswer | null }) {
  if (!answer) return null;
  return (
    <p className="nmnGuinness">
      <Link<typeof NEAR_GUINNESS_HREF> prefetch={false} href={NEAR_GUINNESS_HREF}>
        {nearGuinnessLine(answer)}
      </Link>
    </p>
  );
}

/** The active browse area's display label, or null for a located answer. */
function resolveAreaLabel(borough: string | null, patch: NightPatch | null): string | null {
  return borough ?? patch?.label ?? null;
}

/** Pre-action instruction. It never claims a Venue has already been accepted. */
function acceptanceReceiptText(allowVenueAcceptance: boolean): string | null {
  return allowVenueAcceptance ? "Choose a pub to keep for tonight." : null;
}

/** Why we're answering from a patch instead of the viewer's own spot, in words. */
function patchStatusMessage(areaLabel: string | null, patchReason: PatchReason): string | null {
  return areaLabel && patchReason
    ? patchReason === "denied"
      ? `Location's off. Showing prices around ${areaLabel}.`
      : patchReason === "none"
        ? `Nothing priced within reach, so here's ${areaLabel}.`
        : `No location on this device, so here's ${areaLabel}.`
    : null;
}

/**
 * Honest, derived coverage note for the active patch: real priced-pub counts
 * from the slim index in memory, never a uniform claim. Borough view carries
 * no patch profile, so it stays null.
 */
function patchCoverageNote(
  patch: NightPatch | null,
  patchProfile: PatchCapabilityProfile | null,
): string | null {
  return patch && patchProfile ? summarisePatchEvidence(patchProfile) : null;
}

/** Whether the active patch's real coverage is thin (the #474 demand-capture ask). */
function patchCoverageIsLimited(
  patch: NightPatch | null,
  patchProfile: PatchCapabilityProfile | null,
): boolean {
  return Boolean(patch && patchProfile && patchIsLimited(patchProfile));
}

export function shouldResolveInitialNearPatch(
  initialPatchId: string | null | undefined,
  activePatchId: string | null | undefined,
): boolean {
  return Boolean(initialPatchId && initialPatchId !== activePatchId);
}

export function shouldStartNearAutoLocate(input: {
  autoLocate: boolean;
  alreadyStarted: boolean;
  hasInitialLocation: boolean;
  bootPatchId: string | null;
}): boolean {
  return (
    input.autoLocate &&
    !input.alreadyStarted &&
    !input.hasInitialLocation &&
    !input.bootPatchId
  );
}

export default function NearMeNow({
  cityId = DEFAULT_CITY_ID,
  onSelectVenue,
  mapHref,
  autoLocate = false,
  venues,
  loadPints,
  filter = null,
  priceForNearest,
  onListed,
  uncovered = false,
  onOtherCity,
  initialLocation = null,
  hostLocate,
  pubsLoadedWithin,
  initialPatchId = null,
  syncPatchToUrl = false,
  allowVenueAcceptance = false,
  titledByHost = false,
  showPriceTrust = false,
  guinnessPrices,
  drinkLanes,
}: NearMeNowProps) {
  const router = useRouter();
  const pathname = usePathname();
  const bootPatch = resolveNightPatch(initialPatchId);
  // Map mode (initialLocation) resolves an answer on mount — start on the
  // spinner, not the idle CTA, so there is no "Find my pint" flash.
  // Shareable patch links start idle and let pickPatch() flip to requesting
  // so a missed effect can never leave a permanent locate spinner.
  const [state, setState] = useState<LocateState>(initialLocation ? "requesting" : "idle");
  const [cards, setCards] = useState<NearMeCard[]>([]);
  const [nearestPub, setNearestPub] = useState<NearestPub | null>(null);
  const [scope, setScope] = useState<NearMeScope>("none");
  // The doorstep pub the saving line compares against. Set only by an answer
  // from the reader's own fix; every new answer clears it (beginAnswer).
  const [nearest, setNearest] = useState<NearMeCard | null>(null);
  const [borough, setBorough] = useState<string | null>(null);
  const [patch, setPatch] = useState<NightPatch | null>(null);
  const [patchReason, setPatchReason] = useState<PatchReason>(null);
  // Honest, derived coverage tier for the active patch (Wayfinder 3.1): real
  // priced-pub counts from the slim index in memory, never a uniform claim.
  const [patchProfile, setPatchProfile] = useState<PatchCapabilityProfile | null>(null);
  // Located fine but nothing priced within reach: the honest "we do not cover
  // where you are yet" state, carrying the REAL nearest supported patch.
  const [outsideCoverage, setOutsideCoverage] = useState<{ nearest: NearestPatch | null; note: string | null } | null>(null);
  const [acceptanceError, setAcceptanceError] = useState("");
  // The cheapest listed Guinness in a 15 minute walk of the answer's centre,
  // set beside the cards. Null for a centre the reader is not standing at
  // (a fallback patch, a borough), because a walk from there means nothing.
  const [guinness, setGuinness] = useState<NearGuinnessAnswer | null>(null);
  const answerGuinness = useCallback(
    (lat: number, lng: number, slim: PricedPoint[]): NearGuinnessAnswer | null =>
      guinnessPrices && guinnessPrices.length > 0
        ? cheapestGuinnessNearby(lat, lng, slim, guinnessPrices)
        : null,
    [guinnessPrices],
  );
  // The centre the Cheapest anything chips rank from, and the index they read.
  // Null exactly when the Guinness line is: a fallback centre or a borough is
  // not a place the reader can walk 15 minutes from.
  const [drinkCentre, setDrinkCentre] = useState<{ lat: number; lng: number } | null>(null);
  const [drinkVenues, setDrinkVenues] = useState<readonly NearDrinkPoint[]>([]);
  const setNearDrinks = useCallback(
    (centre: { lat: number; lng: number } | null, slim: PricedPoint[]) => {
      setDrinkCentre(centre);
      setDrinkVenues(centre ? slim : []);
      setGuinness(centre ? answerGuinness(centre.lat, centre.lng, slim) : null);
    },
    [answerGuinness],
  );
  const drinkLanesWithGuinness = useMemo<NearDrinkLanes | null>(
    () => (drinkLanes ? { ...drinkLanes, guinness: nearGuinnessRows(guinnessPrices) } : null),
    [drinkLanes, guinnessPrices],
  );
  const drinks: NearDrinksView | null =
    drinkCentre && drinkLanesWithGuinness
      ? { centre: drinkCentre, venues: drinkVenues, lanes: drinkLanesWithGuinness }
      : null;
  const slimRef = useRef<PricedPoint[] | null>(venues ?? null);
  const loadingSlimRef = useRef<Promise<PricedPoint[] | null> | null>(null);
  /** The pub list or the price list did not answer, which is not an empty list. */
  const [pintsUnread, setPintsUnread] = useState(false);
  // What the reader last asked for, so a retry re-answers THAT rather than
  // dropping them back on the idle screen. Store the target instead of a
  // callback so the answer paths do not need to reference themselves.
  const retryTargetRef = useRef<RetryTarget | null>(null);
  const answerGenerationRef = useRef(0);
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const isOpen = useCallback(() => mountedRef.current && window.location.pathname === pathname, [pathname]);
  const ownsAnswer = useCallback((generation: number) => generation === answerGenerationRef.current && isOpen(), [isOpen]);
  const askRef = useRef(0);
  const autoLocateStartedRef = useRef(false);
  const [activeAnswerGeneration, setActiveAnswerGeneration] = useState(0);
  const lastTrackedAnswerRef = useRef(0);
  const [answerContext, setAnswerContext] = useState<{ source: NearAnswerSource; generation: number } | null>(null);
  const beginAnswer = useCallback(() => {
    askRef.current += 1;
    const generation = ++answerGenerationRef.current;
    setActiveAnswerGeneration(generation);
    setNearest(null);
    setNearestPub(null);
    return generation;
  }, []);
  const priceTrust = useNearPriceTrust(
    cards,
    showPriceTrust,
    activeAnswerGeneration,
    answerContext?.generation ?? null,
  );
  useEffect(() => { if (state === "ready" && (nearestPub || cards.length || !pintsUnread)) onListed?.([...cards, nearestPub].flatMap((pub) => pub?.id ?? [])); }, [cards, nearestPub, onListed, pintsUnread, state]);
  const savingLine = showPriceTrust ? nearSavingLine(cards, nearest) : null;

  const resolvedMapHref = mapHref ?? mapHrefForCity(cityId);

  // Cache the city index on this instance. In map mode, supplied venues replace
  // that cache when filters change, so each answer uses the current pub list.
  // Never throws to the caller. A read that failed answers null and is not kept,
  // so the next answer reads again and no answer mistakes it for an empty area.
  const loadSlim = useCallback(async (): Promise<PricedPoint[] | null> => {
    if (slimRef.current) return slimRef.current;
    loadingSlimRef.current ??= loadSlimVenuesForCityResult(cityId)
      .then(({ rows, status }) => (status === "ready" || rows.length > 0 ? rows : null), () => null)
      .then((rows) => {
        loadingSlimRef.current = null;
        if (rows) slimRef.current = rows;
        return rows;
      });
    return loadingSlimRef.current;
  }, [cityId]);
  // `ranked` is the list the price rows come from. `slim` answers the rest.
  const loadRanked = useCallback(async () => {
    const [slim, pints] = await Promise.all([loadSlim(), loadPints?.() ?? null]);
    const ranked = loadPints ? pints : slim;
    return { slim: slim ?? [], ranked: ranked ?? [], unread: ranked === null };
  }, [loadPints, loadSlim]);

  // Answer from a patch centre with the same ranker the located path uses, so
  // walk minutes stay real (they read from the patch's walking heart).
  const pickPatch = useCallback(
    (
      next: NightPatch,
      reason: PatchReason = null,
      answerSource: NearAnswerSource = "picked-area",
    ) => {
      const generation = beginAnswer();
      retryTargetRef.current = { kind: "patch", patch: next, reason, source: answerSource };
      setState("requesting");
      setPatch(next);
      setBorough(null);
      setOutsideCoverage(null);
      if (reason !== null) setPatchReason(reason);
      void loadRanked()
        .then(({ slim, ranked, unread }) => {
          if (!ownsAnswer(generation)) return;
          setPintsUnread(unread);
          try {
            const answer = rankNearMe(next.lat, next.lng, ranked);
            // A centre the reader fell back to (location off or unavailable)
            // is not where they are standing; its rows carry no walk time.
            const fallbackCentre = reason === "denied" || reason === "unavailable";
            setCards(fallbackCentre ? withoutWalkTimes(answer.cards) : answer.cards);
            setNearDrinks(fallbackCentre ? null : { lat: next.lat, lng: next.lng }, slim);
            setScope(answer.scope);
            // Derive this patch's honest coverage tier from the priced pubs actually
            // in the slim index (real counts, no uniform claim).
            setPatchProfile(unread ? null : derivePatchProfile(next, { venues: slim }));
          } catch {
            setCards([]);
            setNearDrinks(null, []);
            setScope("none");
            setPatchProfile(null);
          }
          setAnswerContext({ source: answerSource, generation });
          setState("ready");
          writeRememberedArea({ kind: "patch", id: next.id });
          if (syncPatchToUrl && pathname && ownsAnswer(generation)) {
            try {
              const params = new URLSearchParams(
                typeof window !== "undefined" ? window.location.search : "",
              );
              params.set("patch", next.id);
              const query = params.toString();
              router.replace<string>(samePathWithQuery(pathname, query), { scroll: false });
            } catch {
              // URL sync is best-effort — never block the answer.
            }
          }
        })
        .catch(() => {
          if (!ownsAnswer(generation)) return;
          // Slim index miss must still surface the chosen patch, never hang on
          // the locate spinner — empty cards + AreaPicker remain available.
          setCards([]);
          setNearDrinks(null, []);
          setScope("none");
          setPatchProfile(null);
          setAnswerContext({ source: answerSource, generation });
          setState("ready");
        });
    },
    [beginAnswer, loadRanked, ownsAnswer, pathname, router, setNearDrinks, syncPatchToUrl],
  );

  const pickBorough = useCallback(
    (name: string, answerSource: NearAnswerSource = "picked-area") => {
      const generation = beginAnswer();
      retryTargetRef.current = { kind: "borough", name, source: answerSource };
      void loadRanked().then(({ ranked, unread }) => {
        if (!ownsAnswer(generation)) return;
        setPintsUnread(unread);
        setCards(rankBoroughCheapest(ranked, name));
        setNearDrinks(null, []);
        setBorough(name);
        setPatch(null);
        setPatchProfile(null);
        setOutsideCoverage(null);
        setScope("walkable");
        setAnswerContext({ source: answerSource, generation });
        setState("ready");
        writeRememberedArea({ kind: "borough", name });
      });
    },
    [beginAnswer, loadRanked, ownsAnswer, setNearDrinks],
  );

  // No fix (denied / unavailable / nothing priced in range): answer anyway.
  // Last remembered area first, central London otherwise — the pint before
  // the question, always.
  const answerWithoutFix = useCallback(
    (reason: Exclude<PatchReason, null>) => {
      const remembered = readRememberedArea();
      if (remembered?.kind === "borough") {
        setPatchReason(reason);
        pickBorough(remembered.name, "remembered-area");
        return;
      }
      const rememberedPatch =
        remembered?.kind === "patch" ? resolveNightPatch(remembered.id) : null;
      pickPatch(
        rememberedPatch ?? CENTRAL_PATCH,
        reason,
        rememberedPatch ? "remembered-area" : "default-area",
      );
    },
    [pickBorough, pickPatch],
  );

  const answerLocation = useCallback((lat: number, lng: number) => {
    const city = enabledCityContainingPoint(lat, lng)?.id;
    if (onOtherCity && city && city !== cityId) return onOtherCity(city, { lat, lng });
    const generation = ++answerGenerationRef.current;
    retryTargetRef.current = { kind: "location", lat, lng };
    void loadRanked().then(({ slim, ranked, unread }) => {
      if (!ownsAnswer(generation)) return;
      setPintsUnread(unread);
      setActiveAnswerGeneration(generation);
      setNearest(null);
      setNearestPub(null);
      const answer = rankNearMe(lat, lng, ranked);
      const closest = nearestListedPub(lat, lng, ranked === slim ? slim : [...slim, ...pubsOnlyIn(ranked, slim)], answerPubIds(answer));
      setNearestPub(closest && (pubsLoadedWithin?.(lat, lng, closest.distanceKm) ?? true) ? closest : null);
      if (answer.scope === "none" && !loadPints && !unread && (!city || city === DEFAULT_CITY_ID)) {
        // Located fine, but nothing priced in range: say that we do not cover
        // here yet and take the demand. The patches are all in London, so only
        // a reader in London hears which one is nearest.
        setCards([]);
        setNearDrinks(null, []);
        setBorough(null);
        setPatch(null);
        setPatchProfile(null);
        setPatchReason(null);
        setOutsideCoverage({ nearest: city ? nearestSupportedPatch(lat, lng) : null, note: UNCOVERED_NOTE[nearMePlace({ lat, lng })] ?? null });
        setAnswerContext({ source: "location", generation });
        setState("ready");
        return;
      }
      setCards(answer.cards);
      setNearDrinks({ lat, lng }, slim);
      setScope(answer.scope);
      setNearest(answer.nearest);
      setState("ready");
      setBorough(null);
      setPatch(null);
      setPatchProfile(null);
      setPatchReason(null);
      setOutsideCoverage(null);
      setAnswerContext({ source: "location", generation });
    });
  }, [cityId, loadPints, loadRanked, onOtherCity, ownsAnswer, pubsLoadedWithin, setNearDrinks]);

  const refreshAnswer = useCallback(() => {
    const target = retryTargetRef.current;
    if (!target) return;
    if (target.kind === "location") answerLocation(target.lat, target.lng);
    else if (target.kind === "patch") pickPatch(target.patch, target.reason, target.source);
    else pickBorough(target.name, target.source);
  }, [answerLocation, pickBorough, pickPatch]);

  useEffect(() => {
    if (!venues || slimRef.current === venues) return;
    slimRef.current = venues;
    const generation = answerGenerationRef.current;
    void loadSlim().then(() => {
      if (!ownsAnswer(generation)) return;
      refreshAnswer();
    });
  }, [loadSlim, ownsAnswer, refreshAnswer, venues]);

  const answeredPintsRef = useRef(loadPints);
  useEffect(() => {
    if (answeredPintsRef.current === loadPints) return;
    answeredPintsRef.current = loadPints;
    refreshAnswer();
  }, [loadPints, refreshAnswer]);

  const showWait = useCallback((wait: "requesting" | "denied" | "unavailable") => {
    if (wait === "requesting") retryTargetRef.current = null;
    setState(wait);
  }, []);
  const { locate, awaitingHost, update } = useNearMeLocate({
    host: hostLocate, near: initialLocation, held: state === "ready" && answerContext?.source === "location",
    askRef, isOpen, beginAnswer, answerLocation, answerWithoutFix, showWait,
  });

  useEffect(() => {
    const startAutoLocate = shouldStartNearAutoLocate({
      autoLocate,
      alreadyStarted: autoLocateStartedRef.current,
      hasInitialLocation: Boolean(initialLocation),
      bootPatchId: bootPatch?.id ?? null,
    });
    if (initialLocation) {
      // A new place without its pubs would name one from the old place.
      if (awaitingHost.current === null) answerLocation(initialLocation.lat, initialLocation.lng);
      return;
    }
    // Shareable patch entry beats auto-locate so deep links stay honest.
    if (bootPatch) {
      if (shouldResolveInitialNearPatch(bootPatch.id, patch?.id)) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        pickPatch(bootPatch, null);
      }
      return;
    }
    if (!startAutoLocate) return;
    autoLocateStartedRef.current = true;
    // Kick off geolocation on mount. locate() sets "requesting" then resolves
    // asynchronously via the Geolocation API — an external-system sync, the
    // documented exception to the no-setState-in-effect guidance.
    locate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLocate, initialLocation, bootPatch?.id]);

  useEffect(() => {
    if (
      !showPriceTrust ||
      (answerContext !== null && !ownsAnswer(answerContext.generation)) ||
      state !== "ready" ||
      !answerContext ||
      lastTrackedAnswerRef.current === answerContext.generation
    ) {
      return;
    }
    lastTrackedAnswerRef.current = answerContext.generation;
    trackEvent(
      "near_answer_ready",
      nearAnswerReadyProps(answerContext.source, cards.length),
    );
  }, [answerContext, cards.length, ownsAnswer, showPriceTrust, state]);

  const openVenue = useCallback(
    (id: string) => {
      if (showPriceTrust && answerContext) {
        const position = cards.findIndex((card) => card.id === id) + 1;
        if (position > 0) {
          trackEvent(
            "near_venue_opened",
            nearVenueOpenedProps(answerContext.source, position),
          );
        }
      }
      if (onSelectVenue) onSelectVenue(id);
      else router.push<string>(venueMapUrl(id));
    },
    [answerContext, cards, onSelectVenue, router, showPriceTrust],
  );

  // Explicit acceptance (§4.8): only "Keep for tonight" reaches here. Opening a card
  // above stays browse-only. Records one PlanningIntent (source "near") carrying
  // the active area, tonight, and the price provenance, then hands the Venue off
  // via the accept deep link. A storage failure stays on Near, reports the error,
  // and emits nothing, so an unrecorded acceptance is never counted. Embedded
  // Map answers never wire this action.
  const acceptVenue = useCallback(
    (id: string) => {
      const result = acceptNearVenue({
        venueId: id,
        area: rawAcceptArea(patch, borough),
        // Near answers "right now"; no explicit future date is chosen.
        startsAt: null,
        observedAt:
          priceTrust && priceTrust !== "loading"
            ? nearPriceTrustObservedAt(priceTrust.results, id)
            : null,
        fallbackCityId: resolveFallbackCityId(cityId),
      });
      if (!result.accepted || !result.telemetry) {
        setAcceptanceError(VENUE_ACCEPTANCE_STORAGE_ERROR);
        return;
      }
      setAcceptanceError("");
      trackEvent("venue_accepted", result.telemetry);
      router.push<string>(result.href);
    },
    [patch, borough, cityId, priceTrust, router],
  );

  const areaLabel = resolveAreaLabel(borough, patch);
  // Pre-action instruction. Shown only when acceptance is available, so the
  // embedded browse-only surface stays uncluttered.
  const acceptReceipt = acceptanceReceiptText(allowVenueAcceptance);
  const patchMessage = patchStatusMessage(areaLabel, patchReason);

  // Honest, derived coverage tier for the active patch. The note reads from real
  // priced-pub counts (slim index in memory); a "limited" patch also gets the
  // #474 demand-capture ask so a thin zone captures demand — value first, always
  // after the pints. Borough view carries no patch profile, so it is skipped.
  const patchEvidenceNote = filter ? null : patchCoverageNote(patch, patchProfile);
  const patchLimited = !filter && patchCoverageIsLimited(patch, patchProfile);
  const headline = landedHeadline(cards.length, { scope, borough, patchLabel: patch?.label }, areaLabel, filter, pintsUnread);
  const { sectionRef, press, announcement } = useAnswerHandoff(answerContext?.generation ?? 0, headline);
  const onRetryPints: PressHandler | null = pintsUnread ? (event) => press(event, refreshAnswer) : null;
  const onUpdate: PressHandler = (event) => press(event, locate);
  // An update that found no position keeps the answer and still offers another area.
  const areaPicker = update && update !== "waiting"
    ? <AreaPicker activeLabel="" loadSlim={loadSlim} onPickPatch={pickPatch} onPickBorough={pickBorough} /> : null;
  const onClearFilters: PressHandler = (event) => press(event, () => filter?.onClear());
  const nearestShown = nearestPubOnScreen(state, nearestPub, answerContext, activeAnswerGeneration, borough, patch);

  return (
    <section ref={sectionRef} tabIndex={-1} className="nmn" aria-label="Find nearby cheap pints">
      <p className="sr-only" role="status">{nearMeUpdateLine(update) || announcement}</p>
      {state === "idle" ? (
        <NearMeIdleIntro
          onLocate={locate}
          onPickPatch={pickPatch}
          titledByHost={titledByHost}
        />
      ) : null}

      {state === "requesting" ? <NearMeRequestingStatus patch={patch} /> : null}

      {state === "denied" || state === "unavailable" ? (
        // answerWithoutFix is already resolving an area answer; this shows only
        // for the beat the slim index takes to arrive.
        <NearMeFallbackStatus />
      ) : null}

      <UncoveredNote shown={uncovered} state={state} areaLabel={areaLabel} pubs={[...cards, nearestShown]} />
      <NearestPubAnswer
        priceFor={priceForNearest}
        pub={nearestShown}
        onOpen={openVenue}
        titledByHost={titledByHost}
        filter={filter}
      />

      {state === "ready" && outsideCoverage ? (
        <NearMeOutsideCoverage
          {...outsideCoverage}
          mapHref={resolvedMapHref}
          onPickPatch={pickPatch}
          update={update}
          onUpdate={onUpdate}
        />
      ) : null}

      {state === "ready" && !outsideCoverage && !borough && !patch ? (
        <NearMeLocatedAnswer
          scope={scope}
          filter={filter}
          onRetryPints={onRetryPints}
          onClearFilters={onClearFilters}
          titledByHost={titledByHost}
          cards={cards}
          savingLine={savingLine}
          onOpen={openVenue}
          onAccept={acceptVenue}
          allowVenueAcceptance={allowVenueAcceptance}
          acceptReceipt={acceptReceipt}
          acceptanceError={acceptanceError}
          priceTrust={priceTrust}
          guinness={guinness}
          drinks={drinks}
          resolvedMapHref={resolvedMapHref}
          areaPicker={areaPicker}
          update={update}
          onUpdate={onUpdate}
        />
      ) : null}

      {state === "ready" && areaLabel ? (
        <NearMeAreaAnswer
          scope={scope}
          filter={filter}
          onRetryPints={onRetryPints}
          onClearFilters={onClearFilters}
          borough={borough}
          patch={patch}
          patchProfile={patchProfile}
          areaLabel={areaLabel}
          titledByHost={titledByHost}
          patchMessage={patchMessage}
          patchEvidenceNote={patchEvidenceNote}
          patchLimited={patchLimited}
          cards={cards}
          onOpen={openVenue}
          onAccept={acceptVenue}
          allowVenueAcceptance={allowVenueAcceptance}
          acceptReceipt={acceptReceipt}
          acceptanceError={acceptanceError}
          priceTrust={priceTrust}
          guinness={guinness}
          drinks={drinks}
          loadSlim={loadSlim}
          onPickPatch={pickPatch}
          onPickBorough={pickBorough}
          onLocate={locate}
        />
      ) : null}
    </section>
  );
}

function NearMeIdleIntro({
  onLocate,
  onPickPatch,
  titledByHost,
}: {
  onLocate: () => void;
  onPickPatch: (patch: NightPatch) => void;
  /** The map's near-me sheet names itself in its chrome, so no kicker there. */
  titledByHost: boolean;
}) {
  const hint = (
    <p className="nmnHint">We only use your location to rank pubs nearby. Nothing is stored.</p>
  );
  const patches = (
    <div className="nmnQuickPatches">
      <p className="nmnQuickPatchesLabel">Or choose a London area</p>
      {/* What a patch answers, said once and only on the page: the map's
          sheet is a tighter host with its own title. */}
      {titledByHost ? null : (
        <p className="nmnQuickPatchesNote">
          Browse prices without sharing your location.
        </p>
      )}
      <ul className="nmnAreaChips" aria-label="Pick an area">
        {NIGHT_PATCHES.map((entry) => (
          <li key={entry.id}>
            <ReadyButton
              type="button"
              className="nmnBoroughChip"
              onClick={() => onPickPatch(entry)}
            >
              {entry.label}
            </ReadyButton>
          </li>
        ))}
      </ul>
    </div>
  );

  // Hosted in the map's near-me sheet: the sheet chrome carries the title, so
  // the intro keeps its own compact head and button.
  if (titledByHost) {
    return (
      <div className="nmnIntro">
        <h1 className="nmnLede">{nearIntroLede()}</h1>
        <ReadyButton
          type="button"
          className="nmnLocate"
          data-primary-action=""
          onClick={onLocate}
        >
          <LocateFixed size={16} aria-hidden="true" /> Find my pint
        </ReadyButton>
        {hint}
        {patches}
      </div>
    );
  }

  // The /near route: the head is the Screen primitive
  // (docs/design/LAUNCH_SCREENS.md), and Find my pint is its one primary. The
  // patch chips underneath are the way onward without granting location.
  return (
    <Screen
      as="div"
      className="nmnScreen"
      kicker="Near you"
      title={nearIntroLede()}
      titleId="near-title"
      primary={
        <ReadyButton type="button" onClick={onLocate}>
          <LocateFixed size={16} aria-hidden="true" /> Find my pint
        </ReadyButton>
      }
    >
      {hint}
      {patches}
    </Screen>
  );
}

function NearMeRequestingStatus({ patch }: { patch: NightPatch | null }) {
  return (
    <div className="nmnStatus" role="status">
      <span className="nmnSpinner" aria-hidden="true" />
      {patch
        ? `Loading pint prices around ${patch.label}…`
        : "Loading pint prices near you…"}
    </div>
  );
}

function NearMeFallbackStatus() {
  return (
    <div className="nmnStatus" role="status">
      <span className="nmnSpinner" aria-hidden="true" />
      Loading pint prices in town…
    </div>
  );
}

const UNCOVERED_NOTE: Partial<Record<NearMePlace, string>> = {
  uncovered: "Tap Near me on the map to see the pubs we have here so far.",
  "outside-uk": OUTSIDE_UK_COPY,
};

function NearMeOutsideCoverage({
  nearest,
  note,
  mapHref,
  onPickPatch,
  update,
  onUpdate,
}: {
  nearest: NearestPatch | null;
  note: string | null;
  mapHref: string;
  onPickPatch: (patch: NightPatch) => void;
  update: NearMeUpdate;
  onUpdate: PressHandler;
}) {
  return (
    <div className="nmnOutside">
      <UnsupportedAreaPreview
        nearest={nearest}
        source="near-empty"
        evidenceNote={note}
        onPickPatch={onPickPatch}
      />
      <footer className="nmnFoot nmnFootArea">
        <a className="nmnRetry" href={mapHref}>
          <MapPin size={16} aria-hidden="true" /> Open the full map
        </a>
        <NearMeUpdateButton label="Try my location again" icon={LocateFixed} update={update} onPress={onUpdate} />
        <NearMeUpdateNote update={update} />
      </footer>
    </div>
  );
}

/**
 * The nearest pub to show, or null. Only a ready answer from the reader's own
 * current fix names one: a borough or patch answer has no reader position.
 */
function nearestPubOnScreen(
  state: LocateState,
  pub: NearestPub | null,
  context: { source: NearAnswerSource; generation: number } | null,
  activeGeneration: number,
  borough: string | null,
  patch: unknown,
): NearestPub | null {
  const current = state === "ready" && !borough && !patch &&
    context?.source === "location" && context.generation === activeGeneration;
  return current ? pub : null;
}

/** The price list also holds pubs that the map has not loaded. One of them can be the nearest. */
function pubsOnlyIn(ranked: readonly PricedPoint[], slim: readonly PricedPoint[]): PricedPoint[] {
  const held = new Set(slim.map((pub) => pub.id));
  return ranked.filter((pub) => !held.has(pub.id));
}

/** The pubs a located answer already names: its cards and its saving line's pub. */
function answerPubIds(answer: NearMeAnswer): string[] {
  return [...answer.cards.map((card) => card.id), ...(answer.nearest ? [answer.nearest.id] : [])];
}

function UncoveredNote({ shown, state, areaLabel, pubs }: { shown: boolean; state: LocateState; areaLabel: string | null; pubs: readonly unknown[] }) {
  if (!shown || state !== "ready" || areaLabel) return null;
  return <p className="nmnWiden">We don&rsquo;t cover this area yet.{pubs.some(Boolean) ? " This is what the map has here so far." : null}</p>;
}

function NearestPubAnswer({
  pub,
  priceFor,
  onOpen,
  titledByHost,
  filter,
}: {
  pub: NearestPub | null;
  priceFor?: (id: string, listedGbp?: number) => NearestPubPrice | null;
  onOpen: (id: string) => void;
  titledByHost: boolean;
  filter: NearMeFilterView | null;
}) {
  if (!pub) return null;
  const price = priceFor?.(pub.id, pub.priceGbp);
  const title = filter?.loadedOnly ? `Nearest ${filter.read ? "pub" : "match"} on the map` : "Nearest listed pub";
  return (
    <section className="nmnNearest" aria-label={title}>
      <header className="nmnHead">
        <AnswerHeadline text={title} titledByHost={titledByHost} />
      </header>
      <ReadyButton type="button" className="nmnCard" onClick={() => onOpen(pub.id)}>
        <span className="nmnCardMain">
          <span className="nmnCardName">{pub.name}</span>
          <span className="nmnCardMeta">
            <span className="nmnCardBorough">{pub.borough}</span>
            <span className="nmnCardWalk">
              <Footprints size={14} aria-hidden="true" />
              About {pub.walkMinutes} min · {formatNearDistance(pub.distanceKm)}
            </span>
          </span>
        </span>
        <span className="nmnCardPrice">
          {price ? <PriceBadge className="nmnCardPriceValue" band={price.band}>{price.label}</PriceBadge> : null}
          <span className="nmnCardView">
            {NEAR_ME_VIEW_LABEL}<ChevronRight size={14} aria-hidden="true" />
          </span>
        </span>
      </ReadyButton>
      <p className="nmnHint">
        Pub data includes <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>, ODbL. <DataCreditsLink />
      </p>
    </section>
  );
}

function NearMeLocatedAnswer({
  scope,
  filter,
  onRetryPints,
  onClearFilters,
  titledByHost,
  cards,
  savingLine,
  onOpen,
  onAccept,
  allowVenueAcceptance,
  acceptReceipt,
  acceptanceError,
  priceTrust,
  guinness,
  drinks,
  resolvedMapHref,
  areaPicker,
  update,
  onUpdate,
}: {
  scope: NearMeScope;
  filter: NearMeFilterView | null;
  onRetryPints: PressHandler | null;
  onClearFilters: PressHandler;
  titledByHost: boolean;
  cards: NearMeCard[];
  /** The pounds the top answer is worth against the doorstep pub (nearSavingLine). */
  savingLine: string | null;
  onOpen: (id: string) => void;
  onAccept: (id: string) => void;
  allowVenueAcceptance: boolean;
  acceptReceipt: string | null;
  acceptanceError: string;
  priceTrust?: NearPriceTrustView;
  guinness: NearGuinnessAnswer | null;
  drinks: NearDrinksView | null;
  resolvedMapHref: string;
  areaPicker: ReactNode;
  update: NearMeUpdate;
  onUpdate: PressHandler;
}) {
  const loadedOnly = filter?.loadedOnly ?? false;
  const unchecked = Boolean(filter?.read);
  const explained = scope === "none" && (filter !== null || onRetryPints !== null);
  return (
    <>
      {explained ? <NearMeEmptyAnswer place="near you" filter={filter} onRetry={onRetryPints} onClear={onClearFilters} /> : (
        <header className="nmnHead">
          <AnswerHeadline
            text={scope !== "none" ? nearMeAnswerHeadline({ scope, loadedOnly, unchecked }) : "No recent pint prices to show near you"}
            titledByHost={titledByHost}
          />
          {scope === "widened" ? (
            <p className="nmnWiden">
              {unchecked ? "These pubs are further out."
                : loadedOnly ? "Not many matches loaded near you, so these go further out."
                : `${filter ? "Not many matches" : "Not many priced pubs"} on your doorstep. These are the nearest, a bit further out.`}
            </p>
          ) : scope === "walkable" ? (
            <p className="nmnSub">Within about a 12-minute walk.</p>
          ) : null}
          <NearMeFilterNote filter={filter} />
          {savingLine ? (
            <>
              <p className="nmnSaving" data-testid="near-saving-line">
                {savingLine}
              </p>

            </>
          ) : null}
        </header>
      )}
      <AnswerCards
        cards={cards}
        onOpen={onOpen}
        onAccept={onAccept}
        accept={allowVenueAcceptance}
        receipt={acceptReceipt}
        priceTrust={priceTrust}
        guinness={guinness}
        drinks={drinks}
      />
      {acceptanceError ? <p className="nmnAcceptError" role="alert">{acceptanceError}</p> : null}
      <footer className={areaPicker ? "nmnFoot nmnFootArea" : "nmnFoot"}>
        <a className="nmnRetry" href={resolvedMapHref}>
          <MapPin size={16} aria-hidden="true" /> Open the full map
        </a>
        <NearMeUpdateButton label="Update location" update={update} onPress={onUpdate} />
        <NearMeUpdateNote update={update} />
        {areaPicker}
      </footer>
    </>
  );
}

function NearMeAreaAnswer({
  scope,
  filter,
  onRetryPints,
  onClearFilters,
  borough,
  patch,
  patchProfile,
  areaLabel,
  titledByHost,
  patchMessage,
  patchEvidenceNote,
  patchLimited,
  cards,
  onOpen,
  onAccept,
  allowVenueAcceptance,
  acceptReceipt,
  acceptanceError,
  priceTrust,
  guinness,
  drinks,
  loadSlim,
  onPickPatch,
  onPickBorough,
  onLocate,
}: {
  scope: NearMeScope;
  filter: NearMeFilterView | null;
  onRetryPints: PressHandler | null;
  onClearFilters: PressHandler;
  borough: string | null;
  patch: NightPatch | null;
  patchProfile: PatchCapabilityProfile | null;
  areaLabel: string;
  titledByHost: boolean;
  patchMessage: string | null;
  patchEvidenceNote: string | null;
  patchLimited: boolean;
  cards: NearMeCard[];
  onOpen: (id: string) => void;
  onAccept: (id: string) => void;
  allowVenueAcceptance: boolean;
  acceptReceipt: string | null;
  acceptanceError: string;
  priceTrust?: NearPriceTrustView;
  guinness: NearGuinnessAnswer | null;
  drinks: NearDrinksView | null;
  loadSlim: () => Promise<PricedPoint[] | null>;
  onPickPatch: (patch: NightPatch) => void;
  onPickBorough: (name: string) => void;
  onLocate: () => void;
}) {
  const loadedOnly = filter?.loadedOnly ?? false;
  const unchecked = Boolean(filter?.read);
  return (
    <>
      <header className="nmnHead">
        <AnswerHeadline
          text={nearMeAnswerHeadline({
            scope,
            borough,
            patchLabel: patch?.label ?? null,
            loadedOnly: loadedOnly && cards.length > 0,
            unchecked,
          })}
          titledByHost={titledByHost}
        />
        {patchMessage ? <p className="nmnSub">{patchMessage}</p> : null}
        {patch && scope === "walkable" ? (
          <p className="nmnSub">Within 1 km of this area&rsquo;s centre.</p>
        ) : patch && scope === "widened" ? (
          <p className="nmnWiden">
            {unchecked ? "These pubs are further out."
              : loadedOnly ? `Not many matches loaded around ${patch.label}, so these go further out.`
              : `The nearest prices are further out from ${patch.label}.`}
          </p>
        ) : null}
        {cards.length > 0 ? <NearMeFilterNote filter={filter} /> : null}
        {patchEvidenceNote ? <p className="nmnPatchTier">{patchEvidenceNote}</p> : null}
      </header>
      <AnswerCards
        cards={cards}
        onOpen={onOpen}
        onAccept={onAccept}
        accept={allowVenueAcceptance}
        receipt={acceptReceipt}
        priceTrust={priceTrust}
        guinness={guinness}
        drinks={drinks}
      />
      {acceptanceError ? <p className="nmnAcceptError" role="alert">{acceptanceError}</p> : null}
      {cards.length === 0 && (filter || onRetryPints) ? (
        <NearMeEmptyAnswer place={`around ${areaLabel}`} filter={filter} onRetry={onRetryPints} onClear={onClearFilters} />
      ) : cards.length === 0 ? (
        <div className="nmnOutside">
          <UnsupportedAreaPreview
            area={areaLabel}
            source="area-picker"
            onPickPatch={onPickPatch}
          />
        </div>
      ) : patchLimited ? (
        // Covered but thin: pints shown above, now capture demand for MORE
        // here (the #474 seam wired to LIMITED patches, not just unsupported).
        <div className="nmnOutside">
          <UnsupportedAreaPreview
            area={areaLabel}
            variant="limited"
            evidenceNote={patchProfile?.prices.explanation ?? null}
            source="area-picker"
            onPickPatch={onPickPatch}
          />
        </div>
      ) : null}
      <footer className="nmnFoot nmnFootArea">
        <AreaPicker
          activeLabel={areaLabel}
          loadSlim={loadSlim}
          onPickPatch={onPickPatch}
          onPickBorough={onPickBorough}
        />
        <ReadyButton type="button" className="nmnRetry nmnRetryGhost" onClick={onLocate}>
          <LocateFixed size={16} aria-hidden="true" /> Try my location again
        </ReadyButton>
      </footer>
    </>
  );
}

/** The one caption for the whole list. It heads the list; it never rides a row. */
const NEAR_ME_PRICE_CAPTION = "Cheapest pint";

/** The visible action for the row's browse tap. */
const NEAR_ME_VIEW_LABEL = "View pub";

function NearMeCardBody({
  card,
}: {
  card: NearMeCard;
}) {
  const distance = formatNearDistance(card.distanceKm);
  return (
    <>
      <span className="nmnCardMain">
        <span className="nmnCardName">{card.name}</span>
        <span className="nmnCardMeta">
          <span className="nmnCardBorough">{card.borough}</span>
          {card.walkMinutes != null ? (
            <span className="nmnCardWalk">
              <Footprints size={14} aria-hidden="true" />
              {card.walkMinutes} min
              {distance ? ` · ${distance}` : null}
            </span>
          ) : null}
        </span>

      </span>
      <span className="nmnCardPrice">
        {/* The figure is a plaque wearing its price BAND (lib/priceBand.ts):
            red expensive, yellow average, green cheap. It used to be green
            text on every row, which told a reader every pint here was cheap. */}
        <PriceBadge
          className="nmnCardPriceValue"
          band={priceBand(card.cheapestPrice, priceBandAreaForVenue(card.id))}
        >
          {formatPrice(card.cheapestPrice)}
        </PriceBadge>
        {/* The cue names the row's tap. Keep remains a separate control. */}
        <span className="nmnCardView">
          {NEAR_ME_VIEW_LABEL}
          <ChevronRight size={14} aria-hidden="true" />
        </span>
      </span>
    </>
  );
}

/**
 * The answer list. Rows are hairline-divided list items, not stacked raised
 * boxes, and the price caption is printed ONCE as the list's own column header
 * (design judgement 2026-08-01, finding 2.13). Repeating it on every row spent
 * a full column saying the same thing five times, and it was the column that
 * squeezed the pub's name into an ellipsis.
 */
export function NearMeCardList({
  cards,
  onOpen,
  onAccept,
  priceTrust,
}: {
  cards: NearMeCard[];
  onOpen: (id: string) => void;
  /**
   * When present, each card gains a distinct acceptance action beside the
   * browse tap. When absent, the card is the exact
   * browse-only button it has always been.
   */
  onAccept?: (id: string) => void;
  /** `/near` only. Embedded map answers omit this and keep their compact rows. */
  priceTrust?: NearPriceTrustView;
}) {
  const topShare = nearTopPintShare(cards, priceTrust);
  // The top card qualifies for sharing through its internal price evidence.
  // The install ask waits for this (lib/priceAnswerMoment.ts). A mark, never a
  // beacon.
  const answered = topShare !== null;
  useEffect(() => {
    if (answered) markPriceAnswerMoment("near-answer");
  }, [answered]);
  if (cards.length === 0) return null;
  return (
    <>
    <p className="nmnListCaption">{NEAR_ME_PRICE_CAPTION}</p>
    <ul className="nmnList">
      {cards.map((card, index) => {
        // One share moment on the page: the top answer's own pint.
        const share = index === 0 && topShare?.venueId === card.id ? topShare : null;
        return onAccept ? (
          <li key={card.id} className="nmnCardRow">
            <ReadyButton type="button" className="nmnCard nmnCardBrowse" onClick={() => onOpen(card.id)}>
              <NearMeCardBody card={card} />
            </ReadyButton>
            <ReadyButton
              type="button"
              className="nmnAccept"
              aria-label={`Keep ${card.name} for tonight`}
              onClick={() => onAccept(card.id)}
            >
              Keep for tonight
            </ReadyButton>
            {share ? <SharePintButton share={share} className="nmnSharePint" /> : null}
          </li>
        ) : (
          <li key={card.id}>
            <ReadyButton type="button" className="nmnCard" onClick={() => onOpen(card.id)}>
              <NearMeCardBody card={card} />
            </ReadyButton>
            {share ? <SharePintButton share={share} className="nmnSharePint" /> : null}
          </li>
        );
      })}
    </ul>

    </>
  );
}

/**
 * Compact area chooser. Eight night patches people actually say, in nightlife
 * order — the full borough list demoted behind "More areas". Renders as a
 * floating panel (transform/opacity only) so opening it never shifts the cards.
 */
function AreaPicker({
  activeLabel,
  loadSlim,
  onPickPatch,
  onPickBorough,
}: {
  activeLabel: string;
  loadSlim: () => Promise<PricedPoint[] | null>;
  onPickPatch: (patch: NightPatch) => void;
  onPickBorough: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [showBoroughs, setShowBoroughs] = useState(false);
  const [boroughs, setBoroughs] = useState<string[]>([]);
  // Honest per-patch tiers (Wayfinder 3.1), derived once the panel opens from the
  // priced pubs actually in the slim index — a lightly-covered patch chip says so
  // instead of every chip reading identically supported.
  const [patchProfiles, setPatchProfiles] =
    useState<Record<string, PatchCapabilityProfile> | null>(null);

  useEffect(() => {
    if (!showBoroughs || boroughs.length > 0) return;
    let alive = true;
    void loadSlim().then((slim) => {
      if (alive && slim) setBoroughs(boroughsWithPrices(slim));
    });
    return () => {
      alive = false;
    };
  }, [showBoroughs, boroughs.length, loadSlim]);

  useEffect(() => {
    if (!open || patchProfiles) return;
    let alive = true;
    void loadSlim().then((slim) => {
      if (alive && slim) setPatchProfiles(derivePatchCapabilities({ venues: slim }));
    });
    return () => {
      alive = false;
    };
  }, [open, patchProfiles, loadSlim]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const close = () => {
    setOpen(false);
    setShowBoroughs(false);
  };

  return (
    <div className="nmnArea">
      <ReadyButton
        type="button"
        className="nmnRetry"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <MapPin size={16} aria-hidden="true" /> Change area
        <ChevronDown size={14} aria-hidden="true" className={open ? "nmnAreaCaretOpen" : undefined} />
      </ReadyButton>
      <div className={`nmnAreaPanel${open ? " nmnAreaPanelOpen" : ""}`} aria-hidden={!open}>
        <ul className="nmnAreaChips" aria-label="Pick an area">
          {NIGHT_PATCHES.map((entry) => {
            const profile = patchProfiles?.[entry.id];
            const lightly = profile ? patchIsLimited(profile) : false;
            return (
              <li key={entry.id}>
                <ReadyButton
                  type="button"
                  className="nmnBoroughChip"
                  data-active={entry.label === activeLabel || undefined}
                  data-lightly={lightly || undefined}
                  tabIndex={open ? undefined : -1}
                  title={profile ? patchTierLabel(profile) : undefined}
                  onClick={() => {
                    onPickPatch(entry);
                    close();
                  }}
                >
                  {entry.label}
                  {lightly ? <span className="nmnChipTier">Lightly covered</span> : null}
                </ReadyButton>
              </li>
            );
          })}
        </ul>
        {showBoroughs ? (
          <ul className="nmnAreaChips nmnAreaBoroughs" aria-label="All London boroughs">
            {boroughs.map((name) => (
              <li key={name}>
                <ReadyButton
                  type="button"
                  className="nmnBoroughChip"
                  data-active={name === activeLabel || undefined}
                  tabIndex={open ? undefined : -1}
                  onClick={() => {
                    onPickBorough(name);
                    close();
                  }}
                >
                  {name}
                </ReadyButton>
              </li>
            ))}
          </ul>
        ) : (
          <ReadyButton
            type="button"
            className="nmnAreaMore"
            tabIndex={open ? undefined : -1}
            onClick={() => setShowBoroughs(true)}
          >
            More areas <ChevronDown size={14} aria-hidden="true" />
          </ReadyButton>
        )}
      </div>
    </div>
  );
}
