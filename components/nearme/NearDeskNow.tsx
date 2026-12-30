"use client";

import dynamic from "next/dynamic";
import { requestNearMePosition, type NearMeFix } from "@/lib/nearMeLocation";
import type { NearMeUpdate } from "@/components/nearme/useNearMeLocate";
import NearMeUpdateButton, { NearMeUpdateNote, nearMeUpdateLine } from "@/components/nearme/NearMeUpdateButton";
import { ReadyButton } from "@/components/ui/ready-button";
import { Chip } from "@/components/ui/chip";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LocateFixed } from "lucide-react";

import ReadUnavailable from "@/components/ui/read-unavailable";
import Screen from "@/components/ui/screen";
import { useFocusHandoff } from "@/components/ui/useFocusHandoff";
import { samePathWithQuery } from "@/lib/appLink";
import { replaceAnswerUrl } from "@/lib/pendingNavigation";
import { trackEvent } from "@/lib/analytics";
import {
  DESK_KIND_FILTERS,
  deskAnswerHeadline,
  deskCollapsedChainsAttributes,
  deskEmptyLine,
  deskWidenCaption,
  deskPatchQuery,
  deskPatchReasonLine,
  rankDeskNearMe,
  DESK_TIME_ZONE,
  type DeskAnswer,
  type DeskCard,
  type DeskKindFilter,
  type DeskPatchReason,
} from "@/lib/nearDesk";
import { loadDeskVenues, type DeskVenueLoad } from "@/lib/nearDeskVenues";
import { openingHoursAreFresh } from "@/lib/planRouteEvidence";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { useLiveClock } from "@/lib/useLiveClock";
import {
  CENTRAL_PATCH,
  NIGHT_PATCHES,
  readRememberedArea,
  resolveNightPatch,
  writeRememberedArea,
  type NightPatch,
} from "@/lib/nightPatches";
import {
  shouldResolveInitialNearPatch,
  shouldStartNearAutoLocate,
} from "@/components/nearme/NearMeNow";

import DeskDataCredit from "./DeskDataCredit";

import "./nearMeNow.css";
import "./nearDeskNow.css";

type LocateState = "idle" | "requesting" | "ready";
type PatchReason = DeskPatchReason | null;

function deskIntroLede(): string {
  return "Somewhere to sit and work near you.";
}

const DESK_FILTER_LABELS: Record<DeskKindFilter, string> = {
  all: "All work spots",
  coworking: "Coworking",
  cafe: "Cafés",
  library: "Libraries",
};

function DeskControls({
  kindFilter,
  onKindFilterChange,
  patch,
  onPatchChange,
}: {
  kindFilter: DeskKindFilter;
  onKindFilterChange: (kind: DeskKindFilter) => void;
  patch: NightPatch | null;
  onPatchChange: (next: NightPatch) => void;
}) {
  return (
    <div className="ndnControls">
      <fieldset className="ndnTypeFilters">
        <legend>Work spot type</legend>
        <div className="ndnFilterChoices">
          {DESK_KIND_FILTERS.map((kind) => (
            <Chip
              key={kind}
              aria-pressed={kindFilter === kind}
              onClick={() => onKindFilterChange(kind)}
            >
              {DESK_FILTER_LABELS[kind]}
            </Chip>
          ))}
        </div>
      </fieldset>
      <label className="ndnAreaPicker">
        <span>London area</span>
        <select
          className="uiChip ndnAreaSelect"
          value={patch?.id ?? ""}
          onChange={(event) => {
            const selected = resolveNightPatch(event.currentTarget.value);
            if (selected) onPatchChange(selected);
          }}
        >
          <option value="">Choose an area</option>
          <option value={CENTRAL_PATCH.id}>Central London</option>
          {NIGHT_PATCHES.map((area) => (
            <option key={area.id} value={area.id}>{area.label}</option>
          ))}
        </select>
      </label>
    </div>
  );
}

// The list of verified café menus is only needed for café results in Desk mode.
// A missing optional chunk must not take the location or its directions down with it.
const CafeMenuLink = dynamic<{ card: DeskCard }>(
  () => import("./DeskMenuLink").catch(() => () => null),
  { loading: () => null },
);

function DayPassUnavailable() {
  return <p role="status">Reload to check your stay and nearby pubs.</p>;
}

// Only a result with a recorded day pass can offer these two actions.
const DayPassTools = dynamic<{ card: DeskCard }>(
  () => import("./DayPassTools").catch(() => DayPassUnavailable),
  { loading: () => null },
);

function DeskMenuLink({ card }: { card: DeskCard }) {
  return card.kind === "cafe" ? <CafeMenuLink card={card} /> : null;
}

function DeskDirections({ card }: { card: DeskCard }) {
  return (
    <a
      className="nmnRetry ndnDirections"
      href={venueDirectionsUrl({ lat: card.lat, lng: card.lng }, null, { mode: "walking" })}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Walking directions to ${card.name}`}
    >
      Directions
    </a>
  );
}

function DeskFacts({ card, hoursFresh }: { card: DeskCard; hoursFresh: boolean }) {
  const hasListedWifi = card.verifiedWorkAccess.some((fact) => fact.topic === "wifi");
  return (
    <>
      <ul className="ndnFacts">
        {card.address ? <li>{card.address}</li> : null}
        {card.amenityLines.filter((line) => !(hasListedWifi && line === "Wi-Fi not stated")).map((line) => (
          <li key={line}>{line}</li>
        ))}
        {card.verifiedWorkAccess.length > 0
          ? card.verifiedWorkAccess.map((fact) => <li key={fact.statement}>{fact.statement}</li>)
          : <li>Work access terms and costs not stated</li>}
        <li>{hoursFresh ? card.hoursCaption : "Hours unknown"}</li>
      </ul>
      {hoursFresh && card.hoursRaw ? (
        <details className="ndnHoursMore">
          <summary>Full hours</summary>
          <p className="ndnHoursRaw">{card.hoursRaw}</p>
        </details>
      ) : null}
      {card.verifiedWorkAccess.some((fact) => fact.dayPassEndsAtLocal) && <DayPassTools key={card.id} card={card} />}
    </>
  );
}

function DeskHero({ card, hoursFresh }: { card: DeskCard; hoursFresh: boolean }) {
  const walk = typeof card.walkMinutes === "number"
    ? `About ${card.walkMinutes} min walk`
    : null;
  return (
    <article className="ndnHero">
      <p className="ndnKind">{card.kindLabel}</p>
      <h3 className="ndnHeroName">{card.name}</h3>
      {walk ? <p className="ndnCardFact">{walk}</p> : null}
      <DeskFacts card={card} hoursFresh={hoursFresh} />
      <div className="ndnActions"><DeskMenuLink card={card} /><DeskDirections card={card} /></div>
    </article>
  );
}

function DeskCardList({ cards, hoursFresh }: { cards: DeskCard[]; hoursFresh: boolean }) {
  const rest = cards.slice(1);
  if (rest.length === 0) return null;
  const renderCards = (items: DeskCard[]) => items.map((card) => (
    <li key={card.id}>
      <article className="ndnCard">
        <p className="ndnKind">{card.kindLabel}</p>
        <p className="ndnCardName">{card.name}</p>
        {typeof card.walkMinutes === "number" ? (
          <p className="ndnCardFact">About {card.walkMinutes} min walk</p>
        ) : null}
        <DeskFacts card={card} hoursFresh={hoursFresh} />
        <div className="ndnActions"><DeskMenuLink card={card} /><DeskDirections card={card} /></div>
      </article>
    </li>
  ));
  return (
    <>
      <ol className="nmnList" aria-label="More work spots nearby">{renderCards(rest.slice(0, 4))}</ol>
      {rest.length > 4 ? (
        <details className="ndnMore">
          <summary>Show more coworking spaces</summary>
          <ol className="nmnList" aria-label="Other coworking spaces">{renderCards(rest.slice(4))}</ol>
        </details>
      ) : null}
    </>
  );
}

export default function NearDeskNow({
  autoLocate = false,
  initialPatchId = null,
  syncPatchToUrl = false,
}: {
  autoLocate?: boolean;
  initialPatchId?: string | null;
  syncPatchToUrl?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const bootPatch = resolveNightPatch(initialPatchId);
  const [state, setState] = useState<LocateState>("idle");
  const [answer, setAnswer] = useState<DeskAnswer | null>(null);
  const now = useLiveClock(60_000, Boolean(answer?.hoursObservedAt));
  const hoursFresh = now !== null && openingHoursAreFresh(answer?.hoursObservedAt, now.getTime());
  const [packStatus, setPackStatus] = useState<DeskVenueLoad["status"] | null>(null);
  const [patch, setPatch] = useState<NightPatch | null>(null);
  const [patchReason, setPatchReason] = useState<PatchReason>(null);
  const [kindFilter, setKindFilter] = useState<DeskKindFilter>("all");
  const packRef = useRef<DeskVenueLoad | null>(null);
  const loadingRef = useRef<Promise<DeskVenueLoad> | null>(null);
  const answerGenerationRef = useRef(0);
  const answerAnchorRef = useRef<{ lat: number; lng: number } | null>(null);
  const kindFilterRef = useRef<DeskKindFilter>("all");
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const ownsAnswer = useCallback((generation: number) => (
    mountedRef.current &&
    generation === answerGenerationRef.current &&
    window.location.pathname === pathname
  ), [pathname]);
  const autoLocateStartedRef = useRef(false);
  const lastTrackedAnswerRef = useRef(0);

  const [update, setUpdate] = useState<NearMeUpdate>(null);
  const held = state === "ready" && answer !== null && packStatus === "ready" && patch === null;
  const beginAnswer = useCallback((nextUpdate: NearMeUpdate = null) => {
    setUpdate(nextUpdate);
    return ++answerGenerationRef.current;
  }, []);

  const loadPack = useCallback(async (): Promise<DeskVenueLoad> => {
    if (packRef.current) return packRef.current;
    if (!loadingRef.current) {
      loadingRef.current = loadDeskVenues().then((loaded) => {
        loadingRef.current = null;
        if (loaded.status === "ready") packRef.current = loaded;
        return loaded;
      });
    }
    return loadingRef.current;
  }, []);

  const applyAnswer = useCallback((
    generation: number,
    loaded: DeskVenueLoad,
    next: DeskAnswer,
    nextPatch: NightPatch | null,
    reason: PatchReason,
    anchor: { lat: number; lng: number } | null,
  ) => {
    if (!ownsAnswer(generation)) return;
    setPackStatus(loaded.status);
    setAnswer(next);
    setPatch(nextPatch);
    setPatchReason(reason);
    setState("ready");
    setUpdate(null);
    answerAnchorRef.current = loaded.status === "ready" ? anchor : null;
    if (lastTrackedAnswerRef.current !== generation && loaded.status === "ready") {
      lastTrackedAnswerRef.current = generation;
      trackEvent("desk_answer_served", {
        outcome: next.cards.length > 0 ? "answer" : "thin",
      });
    }
  }, [ownsAnswer]);

  const pickPatch = useCallback((
    next: NightPatch,
    reason: PatchReason = null,
  ) => {
    const generation = beginAnswer();
    setState("requesting");
    setPatch(next);
    void loadPack().then((loaded) => {
      if (!ownsAnswer(generation)) return;
      if (loaded.status === "failed") {
        applyAnswer(generation, loaded, {
          hero: null,
          cards: [],
          scope: "none",
          radiusKm: 0,
          collapsedChains: [],
        }, next, reason, null);
        return;
      }
      const ranked = rankDeskNearMe(next.lat, next.lng, loaded.venues, {
        observedAt: loaded.observedAt,
        timeZone: DESK_TIME_ZONE,
        kindFilter: kindFilterRef.current,
        maxAnswers: kindFilterRef.current === "coworking" ? loaded.venues.length : undefined,
      });
      applyAnswer(generation, loaded, ranked, next, reason, { lat: next.lat, lng: next.lng });
      writeRememberedArea({ kind: "patch", id: next.id });
      if (syncPatchToUrl && pathname && ownsAnswer(generation)) {
        try {
          const query = deskPatchQuery(
            typeof window !== "undefined" ? window.location.search : "",
            next.id,
          );
          replaceAnswerUrl(router, samePathWithQuery(pathname, query));
        } catch {
          // URL sync is best-effort.
        }
      }
    });
  }, [applyAnswer, beginAnswer, loadPack, ownsAnswer, pathname, router, syncPatchToUrl]);

  const answerWithoutFix = useCallback((reason: Exclude<PatchReason, null>) => {
    const remembered = readRememberedArea();
    const rememberedPatch =
      remembered?.kind === "patch" ? resolveNightPatch(remembered.id) : null;
    pickPatch(rememberedPatch ?? CENTRAL_PATCH, reason);
  }, [pickPatch]);

  const answered = useRef<NearMeFix | null>(null);
  const locate = useCallback(() => {
    const refuse = (reason: Exclude<PatchReason, null>) => {
      if (held) setUpdate(reason === "denied" ? "denied" : "unavailable");
      else answerWithoutFix(reason);
    };
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      refuse("unavailable");
      return;
    }
    const generation = beginAnswer(held ? "waiting" : null);
    if (!held) setState("requesting");
    requestNearMePosition(
      held ? answered.current : null,
      (fix) => {
        if (!ownsAnswer(generation)) return;
        answered.current = fix;
        void loadPack().then((loaded) => {
          if (!ownsAnswer(generation)) return;
          if (loaded.status === "failed") {
            applyAnswer(generation, loaded, {
              hero: null,
              cards: [],
              scope: "none",
              radiusKm: 0,
              collapsedChains: [],
            }, null, null, null);
            return;
          }
          const anchor = { lat: fix.lat, lng: fix.lng };
          const ranked = rankDeskNearMe(
            anchor.lat,
            anchor.lng,
            loaded.venues,
            {
              observedAt: loaded.observedAt,
              timeZone: DESK_TIME_ZONE,
              kindFilter: kindFilterRef.current,
              maxAnswers: kindFilterRef.current === "coworking" ? loaded.venues.length : undefined,
            },
          );
          applyAnswer(generation, loaded, ranked, null, null, anchor);
        });
      },
      (error) => {
        if (!ownsAnswer(generation)) return;
        refuse(error.code === error.PERMISSION_DENIED ? "denied" : "unavailable");
      },
    );
  }, [answerWithoutFix, applyAnswer, beginAnswer, held, loadPack, ownsAnswer]);

  const changeKindFilter = useCallback((next: DeskKindFilter) => {
    kindFilterRef.current = next;
    setKindFilter(next);
    const loaded = packRef.current;
    const anchor = answerAnchorRef.current;
    if (loaded?.status !== "ready" || !anchor) return;
    setAnswer(rankDeskNearMe(anchor.lat, anchor.lng, loaded.venues, {
      observedAt: loaded.observedAt,
      timeZone: DESK_TIME_ZONE,
      kindFilter: next,
      maxAnswers: next === "coworking" ? loaded.venues.length : undefined,
    }));
  }, []);

  useEffect(() => {
    const startAutoLocate = shouldStartNearAutoLocate({
      autoLocate,
      alreadyStarted: autoLocateStartedRef.current,
      hasInitialLocation: false,
      bootPatchId: bootPatch?.id ?? null,
    });
    if (bootPatch) {
      if (shouldResolveInitialNearPatch(bootPatch.id, patch?.id)) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        pickPatch(bootPatch, null);
      }
      return;
    }
    if (!startAutoLocate) return;
    autoLocateStartedRef.current = true;
    locate();
    // Mount-only: loadPack/locate/pickPatch stay stable for a given visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoLocate, bootPatch?.id]);

  const { targetRef: sectionRef, press: pressRetry } = useFocusHandoff<HTMLElement>();
  const areaLabel = patch?.label ?? null;
  const headline = answer && answer.scope !== "none"
    ? deskAnswerHeadline({ scope: answer.scope, patchLabel: areaLabel, kindFilter })
    : null;
  const patchMessage = deskPatchReasonLine(areaLabel, patchReason);

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="nmn"
      aria-label="Find a work spot nearby"
      {...deskCollapsedChainsAttributes(answer?.collapsedChains)}
    >
      <p className="sr-only" role="status">{nearMeUpdateLine(update)}</p>
      {state === "idle" ? (
        /* The /near head in Desk mode: the same Screen primitive as Pint
           (docs/design/LAUNCH_SCREENS.md), with Find a work spot as its one primary. */
        <Screen
          as="div"
          className="nmnScreen"
          kicker="Near you"
          title={deskIntroLede()}
          titleId="near-title"
          primary={
            <ReadyButton type="button" onClick={locate}>
              <LocateFixed size={16} aria-hidden="true" /> Find a work spot
            </ReadyButton>
          }
        >
          <p className="nmnHint">You can choose a London area without sharing your location.</p>
          <DeskControls
            kindFilter={kindFilter}
            onKindFilterChange={changeKindFilter}
            patch={patch}
            onPatchChange={pickPatch}
          />
        </Screen>
      ) : null}

      {state === "requesting" ? (
        <div className="nmnStatus" role="status">
          <span className="nmnSpinner" aria-hidden="true" />
          {patch
            ? `Checking work spots around ${patch.label}…`
            : "Checking work spots near you…"}
        </div>
      ) : null}

      {state === "ready" && packStatus === "failed" ? (
        <div role="alert">
          <ReadUnavailable
            subject="work spots near here"
            onRetry={(event) => pressRetry(event, () => (patch ? pickPatch(patch, patchReason) : locate()))}
          />
        </div>
      ) : null}

      {state === "ready" && packStatus === "ready" && answer && answer.cards.length === 0 ? (
        <div className="ndnNoResults">
          <DeskControls
            kindFilter={kindFilter}
            onKindFilterChange={changeKindFilter}
            patch={patch}
            onPatchChange={pickPatch}
          />
          <div className="nmnHead">
            <h2>{deskEmptyLine(kindFilter, areaLabel)}</h2>
            {patchMessage ? <p className="nmnSub">{patchMessage}</p> : null}
          </div>
          <footer className="nmnFoot">
            <NearMeUpdateButton label="Use my location" icon={LocateFixed} update={update} onPress={locate} />
            <NearMeUpdateNote update={update} />
          </footer>
        </div>
      ) : null}

      {state === "ready" && packStatus === "ready" && answer && answer.hero ? (
        <>
          <header className="nmnHead">
            <h2>{headline}</h2>
            {patchMessage ? <p className="nmnSub">{patchMessage}</p> : null}
            {answer.scope === "widened" ? (
              <p className="nmnWiden">{deskWidenCaption(kindFilter)}</p>
            ) : (
              <p className="nmnSub">Within about a 12-minute walk.</p>
            )}
          </header>
          <DeskControls
            kindFilter={kindFilter}
            onKindFilterChange={changeKindFilter}
            patch={patch}
            onPatchChange={pickPatch}
          />
          <DeskHero card={answer.hero} hoursFresh={hoursFresh} />
          <DeskCardList cards={answer.cards} hoursFresh={hoursFresh} />
          <DeskDataCredit observedAt={answer.hoursObservedAt} />
          <footer className="nmnFoot">
            <NearMeUpdateButton label={patch ? "Use my location" : "Update location"} update={update} onPress={locate} />
            <NearMeUpdateNote update={update} />
          </footer>
        </>
      ) : null}
    </section>
  );
}
