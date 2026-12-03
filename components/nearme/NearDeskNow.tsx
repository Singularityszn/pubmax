"use client";

import { ReadyButton } from "@/components/ui/ready-button";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LocateFixed, RotateCw } from "lucide-react";

import Screen from "@/components/ui/screen";
import { samePathWithQuery } from "@/lib/appLink";
import { trackEvent } from "@/lib/analytics";
import {
  deskAnswerHeadline,
  deskCollapsedChainsAttributes,
  deskEmptyLine,
  deskLoadFailedLine,
  deskPatchQuery,
  deskPatchReasonLine,
  rankDeskNearMe,
  DESK_TIME_ZONE,
  type DeskAnswer,
  type DeskCard,
  type DeskPatchReason,
} from "@/lib/nearDesk";
import { loadDeskVenues, type DeskVenueLoad } from "@/lib/nearDeskVenues";
import { openingHoursAreFresh } from "@/lib/planRouteEvidence";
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

const GEO_OPTS: PositionOptions = { enableHighAccuracy: false, timeout: 7000, maximumAge: 60_000 };

function deskIntroLede(): string {
  return "Somewhere to sit and work near you.";
}

function DeskFacts({ card, hero, hoursFresh }: { card: DeskCard; hero?: boolean; hoursFresh: boolean }) {
  return (
    <>
      <ul className="ndnFacts">
        {card.amenityLines.map((line) => (
          <li key={line}>{line}</li>
        ))}
        <li>{hoursFresh ? card.hoursCaption : "Hours unknown"}</li>
      </ul>
      {card.hoursRaw ? (
        <details className="ndnHoursMore">
          <summary>Full hours</summary>
          <p className="ndnHoursRaw">{card.hoursRaw}</p>
        </details>
      ) : null}
      <p className={hero ? "ndnChecked" : "ndnCardFact"}>{card.checkedCaption}</p>
    </>
  );
}

function DeskHero({ card, hoursFresh }: { card: DeskCard; hoursFresh: boolean }) {
  const walk = typeof card.walkMinutes === "number"
    ? `${card.walkMinutes} min walk`
    : null;
  return (
    <article className="ndnHero">
      <p className="ndnKind">{card.kindLabel}</p>
      <h3 className="ndnHeroName">{card.name}</h3>
      {walk ? <p className="ndnCardFact">{walk}</p> : null}
      <DeskFacts card={card} hoursFresh={hoursFresh} hero />
    </article>
  );
}

function DeskCardList({ cards, hoursFresh }: { cards: DeskCard[]; hoursFresh: boolean }) {
  const rest = cards.slice(1);
  if (rest.length === 0) return null;
  return (
    <ol className="nmnList" aria-label="More work spots nearby">
      {rest.map((card) => (
        <li key={card.id}>
          <article className="ndnCard">
            <p className="ndnKind">{card.kindLabel}</p>
            <p className="ndnCardName">{card.name}</p>
            {typeof card.walkMinutes === "number" ? (
              <p className="ndnCardFact">{card.walkMinutes} min walk</p>
            ) : null}
            <DeskFacts card={card} hoursFresh={hoursFresh} />
          </article>
        </li>
      ))}
    </ol>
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
  const hoursFresh = now === null || openingHoursAreFresh(answer?.hoursObservedAt, now.getTime());
  const [packStatus, setPackStatus] = useState<DeskVenueLoad["status"] | null>(null);
  const [patch, setPatch] = useState<NightPatch | null>(null);
  const [patchReason, setPatchReason] = useState<PatchReason>(null);
  const packRef = useRef<DeskVenueLoad | null>(null);
  const loadingRef = useRef<Promise<DeskVenueLoad> | null>(null);
  const answerGenerationRef = useRef(0);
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

  const beginAnswer = useCallback(() => ++answerGenerationRef.current, []);

  const loadPack = useCallback(async (): Promise<DeskVenueLoad> => {
    if (packRef.current) return packRef.current;
    if (!loadingRef.current) {
      loadingRef.current = loadDeskVenues().then((loaded) => {
        packRef.current = loaded;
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
  ) => {
    if (!ownsAnswer(generation)) return;
    setPackStatus(loaded.status);
    setAnswer(next);
    setPatch(nextPatch);
    setPatchReason(reason);
    setState("ready");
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
        }, next, reason);
        return;
      }
      const ranked = rankDeskNearMe(next.lat, next.lng, loaded.venues, {
        observedAt: loaded.observedAt,
        timeZone: DESK_TIME_ZONE,
      });
      applyAnswer(generation, loaded, ranked, next, reason);
      writeRememberedArea({ kind: "patch", id: next.id });
      if (syncPatchToUrl && pathname && ownsAnswer(generation)) {
        try {
          const query = deskPatchQuery(
            typeof window !== "undefined" ? window.location.search : "",
            next.id,
          );
          router.replace<string>(samePathWithQuery(pathname, query), { scroll: false });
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

  const locate = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      answerWithoutFix("unavailable");
      return;
    }
    const generation = beginAnswer();
    setState("requesting");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!ownsAnswer(generation)) return;
        void loadPack().then((loaded) => {
          if (!ownsAnswer(generation)) return;
          if (loaded.status === "failed") {
            applyAnswer(generation, loaded, {
              hero: null,
              cards: [],
              scope: "none",
              radiusKm: 0,
              collapsedChains: [],
            }, null, null);
            return;
          }
          const ranked = rankDeskNearMe(
            position.coords.latitude,
            position.coords.longitude,
            loaded.venues,
            { observedAt: loaded.observedAt, timeZone: DESK_TIME_ZONE },
          );
          applyAnswer(generation, loaded, ranked, null, null);
        });
      },
      (error) => {
        if (!ownsAnswer(generation)) return;
        const reason = error.code === error.PERMISSION_DENIED ? "denied" : "unavailable";
        answerWithoutFix(reason);
      },
      GEO_OPTS,
    );
  }, [answerWithoutFix, applyAnswer, beginAnswer, loadPack, ownsAnswer]);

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

  const areaLabel = patch?.label ?? null;
  const headline = answer && answer.scope !== "none"
    ? deskAnswerHeadline({ scope: answer.scope, patchLabel: areaLabel })
    : null;
  const patchMessage = deskPatchReasonLine(areaLabel, patchReason);

  return (
    <section
      className="nmn"
      aria-label="Find a work spot nearby"
      {...deskCollapsedChainsAttributes(answer?.collapsedChains)}
    >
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
          <p className="nmnHint">We only use your location to rank work spots nearby. Nothing is stored.</p>
          <div className="nmnQuickPatches">
            <p className="nmnQuickPatchesLabel">Or pick a patch</p>
            <ul className="nmnAreaChips" aria-label="Pick an area">
              {NIGHT_PATCHES.map((entry) => (
                <li key={entry.id}>
                  <ReadyButton
                    type="button"
                    className="nmnBoroughChip"
                    onClick={() => pickPatch(entry)}
                  >
                    {entry.label}
                  </ReadyButton>
                </li>
              ))}
            </ul>
          </div>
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
        <p className="ndnEmpty" role="status">{deskLoadFailedLine()}</p>
      ) : null}

      {state === "ready" && packStatus === "ready" && answer && answer.cards.length === 0 ? (
        <div className="nmnHead">
          <h2>{deskEmptyLine()}</h2>
          {patchMessage ? <p className="nmnSub">{patchMessage}</p> : null}
          <div className="nmnQuickPatches">
            <ul className="nmnAreaChips" aria-label="Pick an area">
              {NIGHT_PATCHES.map((entry) => (
                <li key={entry.id}>
                  <ReadyButton
                    type="button"
                    className="nmnBoroughChip"
                    data-active={patch?.id === entry.id ? "" : undefined}
                    onClick={() => pickPatch(entry)}
                  >
                    {entry.label}
                  </ReadyButton>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      {state === "ready" && packStatus === "ready" && answer && answer.hero ? (
        <>
          <header className="nmnHead">
            <h2>{headline}</h2>
            {patchMessage ? <p className="nmnSub">{patchMessage}</p> : null}
            {answer.scope === "widened" ? (
              <p className="nmnWiden">Not many work spots on your doorstep. These are a bit further out.</p>
            ) : (
              <p className="nmnSub">Within about a 12-minute walk.</p>
            )}
          </header>
          <DeskHero card={answer.hero} hoursFresh={hoursFresh} />
          <DeskCardList cards={answer.cards} hoursFresh={hoursFresh} />
          <DeskDataCredit />
          <footer className="nmnFoot">
            <ReadyButton type="button" className="nmnRetry nmnRetryGhost" onClick={locate}>
              <RotateCw size={16} aria-hidden="true" /> Update location
            </ReadyButton>
          </footer>
        </>
      ) : null}
    </section>
  );
}
