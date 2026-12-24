"use client";

import { Suspense, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import SiteNav from "@/components/nav/SiteNav";
import { samePathWithQuery } from "@/lib/appLink";
import { trackEvent } from "@/lib/analytics";
import {
  clearPosterLandingSession,
  isPosterLandingSrc,
} from "@/lib/posterLanding";
import { readPreferredCity, subscribePreferredCity, writePreferredCity } from "@/lib/cityPreference";
import { DEFAULT_CITY_ID, type CityId } from "@/lib/cities";
import {
  NEAR_MODE_QUERY,
  nearUrlNamesContent,
  resolveNearMode,
  shouldSwitchNearMode,
  type NearMode,
} from "@/lib/nearDesk";
import {
  readRememberedNearMode,
  subscribeRememberedNearMode,
  writeRememberedNearMode,
} from "@/lib/nearModePreference";
import type { NearArea } from "@/lib/nearAreas.server";
import { unpackNearDrinkLanes, type NearDrinkLanes, type PackedNearDrinkLanes } from "@/lib/nearCheapestAnything";
import { unpackNearGuinnessPrices, type NearGuinnessPrice, type PackedNearGuinnessPrices } from "@/lib/nearMeAnswer";
import type { PintRouletteFact } from "@/lib/pintRoulette";
import { resolveNightPatch } from "@/lib/nightPatches";

import NearAreaPicker from "./NearAreaPicker";
import RegionalPints from "./RegionalPints";
import NearDeskNow from "./NearDeskNow";
import NearMeNow from "./NearMeNow";
import NearModeSwitch from "./NearModeSwitch";
import NearOnboardingChip from "./NearOnboardingChip";
import NearPintRoulette from "./NearPintRoulette";
import PosterLandingNote from "./PosterLandingNote";
import "./nearPage.css";

function resolveNearAutoLocate(
  searchParams: Pick<URLSearchParams, "get">,
): boolean {
  return searchParams.get("locate") === "1";
}

/**
 * The mode the page renders. `/near` is prerendered once with no query, so
 * the build writes the Pint surface for every URL. Until hydration ends the
 * page must answer Pint too, even for `?mode=desk`, or React finds Desk text
 * where the document holds Pint text and throws #418. The query and the
 * remembered mode both swap in once the browser answers.
 *
 * A link that names its own content (`?patch=`, `?locate=1`, `?src=`) is read
 * from the URL alone: the remembered mode only decides the bare `/near`, so a
 * shared link opens the same page for everyone.
 */
function resolveNearPageMode({
  hydrated,
  modeParam,
  rememberedMode,
  urlNamesContent = false,
}: {
  hydrated: boolean;
  modeParam: string | null;
  rememberedMode: string | null;
  urlNamesContent?: boolean;
}): NearMode {
  if (!hydrated) return "pint";
  return resolveNearMode(modeParam, urlNamesContent ? null : rememberedMode);
}

type NearPageClientProps = {
  areas?: NearArea[];
  /** Listed Guinness rows for the "Cheapest Guinness" line (lib/nearGuinness.server.ts). */
  guinnessPrices?: readonly NearGuinnessPrice[] | PackedNearGuinnessPrices;
  /** Listed wine, cola, coffee and alcohol-free rows for Cheapest anything. */
  drinkLanes?: NearDrinkLanes | PackedNearDrinkLanes;
  /** Stored grades and dates the roulette card may print (lib/pintRouletteFacts.server.ts). */
  rouletteFacts?: readonly PintRouletteFact[];
};

function NearPageBody({ areas = [], guinnessPrices, drinkLanes, rouletteFacts = [] }: NearPageClientProps) {
  const resolvedGuinnessPrices = useMemo(() => unpackNearGuinnessPrices(guinnessPrices), [guinnessPrices]);
  const resolvedDrinkLanes = useMemo(() => unpackNearDrinkLanes(drinkLanes), [drinkLanes]);
  const preferredCity = useSyncExternalStore(
    subscribePreferredCity,
    readPreferredCity,
    () => null,
  );
  // False on the server and through hydration, true after. Everything the
  // body renders from the query waits on it, because the document holds the
  // no-query render (see resolveNearPageMode).
  const hydrated = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const patchParam = searchParams.get("patch");
  // The reader stands in another of our cities than the one the page opened with.
  // It stands until they pick an area, also the area that the address already names.
  const [found, setFound] = useState<{ cityId: CityId; at: { lat: number; lng: number }; patchParam: string | null } | null>(null);
  if (found && found.patchParam !== patchParam) setFound(null);
  const leaveFound = useCallback(() => setFound(null), []);
  const answerInCity = useCallback((city: CityId, at: { lat: number; lng: number }) => {
    writePreferredCity(city);
    setFound({ cityId: city, at, patchParam });
  }, [patchParam]);
  const initialPatchId = found ? null : resolveNightPatch(patchParam)?.id ?? null;
  const cityId = found?.cityId ?? (initialPatchId ? DEFAULT_CITY_ID : preferredCity ?? DEFAULT_CITY_ID);
  const regional = hydrated && !found && Boolean(patchParam && !initialPatchId);
  const area = regional ? areas.find(({ slug }) => slug === patchParam) : undefined;
  const autoLocate = resolveNearAutoLocate(searchParams);
  const rememberedMode = useSyncExternalStore(
    subscribeRememberedNearMode,
    readRememberedNearMode,
    () => null,
  );
  const mode = resolveNearPageMode({
    hydrated,
    modeParam: searchParams.get(NEAR_MODE_QUERY),
    rememberedMode,
    urlNamesContent: nearUrlNamesContent(searchParams),
  });

  const setMode = useCallback((next: NearMode) => {
    if (!shouldSwitchNearMode(mode, next)) return;
    writeRememberedNearMode(next);
    trackEvent("near_mode_switched", { mode: next });
    if (!pathname) return;
    try {
      const params = new URLSearchParams(
        typeof window !== "undefined" ? window.location.search : "",
      );
      params.set(NEAR_MODE_QUERY, next);
      const query = params.toString();
      router.replace<string>(samePathWithQuery(pathname, query), { scroll: false });
    } catch {
      // URL sync is best-effort — the remembered mode still stands.
    }
  }, [mode, pathname, router]);

  // Mount-only: a fresh /near load without src=poster must not inherit a stale
  // poster session from an earlier scan in the same tab.
  useEffect(() => {
    if (!isPosterLandingSrc(searchParams.get("src"))) {
      clearPosterLandingSession();
    }
    // Mount-only by contract: later query changes must not clear this session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="nmnPage">
      {/* Standard app chrome (journey audit P0): same floating SiteNav pill as
          every other app page. /near is not a primary-nav destination, so no
          active key is set (Map stays unlit). */}
      <SiteNav />
      <main id="main" className="nmnPageBody">
        {/* Physical QR arrival (PLG Wave 2): one honest orientation line when
            the drinker scanned a bar poster or beer mat into /near?src=poster. */}
        <PosterLandingNote query={hydrated ? searchParams : null} />
        {!regional && <NearModeSwitch value={mode} onChange={setMode} />}
        {areas.length > 0 && (regional || mode === "pint") && (
          <NearAreaPicker areas={areas} value={area?.slug ?? initialPatchId ?? ""} onChoose={leaveFound} />
        )}
        {/* Idle-first on /near so patch chips are reachable without granting
            location. Shareable ?patch= deep links answer immediately. */}
        {regional ? (
          <RegionalPints area={area} key={area?.slug} />
        ) : mode === "desk" ? (
          <NearDeskNow
            autoLocate={hydrated && autoLocate}
            initialPatchId={initialPatchId}
            syncPatchToUrl
          />
        ) : (
          <NearMeNow
            key={cityId}
            cityId={cityId}
            autoLocate={hydrated && autoLocate}
            initialPatchId={initialPatchId}
            initialLocation={found?.at}
            onOtherCity={answerInCity}
            syncPatchToUrl
            allowVenueAcceptance
            showPriceTrust
            guinnessPrices={resolvedGuinnessPrices}
            drinkLanes={resolvedDrinkLanes}
          />
        )}
        {/* Pint roulette sits under the whole Pint answer, never in front of
            it: the answer is the page, and a random pick is the aside. */}
        {regional || mode === "desk" ? null : <NearPintRoulette key={`roulette-${cityId}`} facts={rouletteFacts} cityId={cityId} />}
        {/* The first-run setup is offered here, under the answer, and never
            stands in front of it (owner decision 16 Oct 2026). */}
        {!regional && <NearOnboardingChip />}
      </main>
    </div>
  );
}

export default function NearPageClient(props: NearPageClientProps = {}) {
  return (
    <Suspense fallback={<div className="nmnPage" aria-busy="true" />}>
      <NearPageBody {...props} />
    </Suspense>
  );
}
