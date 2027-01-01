"use client";

import { useAuth } from "@/components/auth/authContext";
import { useOwnedActivePlan } from "@/components/night/useOwnedActivePlan";
import { useMemberPlanReadStatus } from "@/components/plan/useMemberPlanForShare";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import Link from "next/link";

import { buttonVariants } from "@/components/ui/buttonVariants";
import VenueImage from "@/components/media/VenueImage";
import { usePlanChatSent } from "@/components/plan/PlanChatSend";
import SparePlacesDoor from "@/components/plan/SparePlacesDoor";
import PlanCoverPicker from "@/components/plan/PlanCoverPicker";
import PlanCoverArtwork from "@/components/plan/PlanCoverArtwork";
import { canonicalStateFromBody } from "@/components/plan/PlanSummary";
import PlanRoundForecast from "@/components/plan/PlanRoundForecast";
import { AccountTools, useAccountlessSeat } from "@/components/plan/useGuestPlans";
import { readPlanMemberProjection, readPlanMemberResult, useAccountScopedState, usePlanMemberRead } from "@/components/plan/usePlanMemberRead";
import { Button } from "@/components/ui/button";
import { isPlanActiveNow, subscribeActivePlan } from "@/lib/activePlan";
import { NIGHT_CRAWL_ENGAGE_EVENT, NIGHT_CRAWL_STOP_CONFIRMED_EVENT } from "@/lib/nightCrawlEngage";
import { askToInviteMates } from "@/lib/inviteMates";
import type { PlanState } from "@/lib/plan";
import { planChatHref } from "@/lib/planChatSent";
import { planNewYearHoursNote, planVisitedRevealPositions } from "@/lib/planPresentation";
import { isPlanPreviewProjection } from "@/lib/planPrivacy";
import { planStopsAhead } from "@/lib/planStopsAhead";
import { usePlanScheduledEnd } from "@/lib/usePlanScheduledEnd";
import { parsePlanCapabilitySnapshot, planCapabilityEvent, planCapabilityOnItsWay, readPlanCapabilitySnapshot } from "@/lib/planSessionCapability";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { parseUkBaseRestoreResponse } from "@/lib/ukBasePubById";
import { loadSurfaceJson } from "@/lib/surfaceDataCache";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { directVenueImageUrl } from "@/lib/venueImages";

// THE PLAN AS ONE CARD (PlanAstra 7.4; launch UX variations, V2 "Plan").
//
// A member opens their plan on a phone and reads the whole night before the
// route: the first stop's photograph, the plan's own name, when it starts in
// words, who is coming, and three ways onward. The server never renders it:
// the page's HTML carries only the privacy preview (§4.10), so the card
// appears once the capability-gated member read answers, through the SAME
// shared read the route and the crew spend (usePlanMemberRead, F-34). A read
// that comes back as the preview takes the card down again.
//
// Coral is spent once here. Before the night, "Invite mates" is the card's
// one filled action, and once the host sent the plan to a group chat
// (PlanChatSend.tsx) "Open the chat" takes its place. While the night is on, "Night mode" takes it and the
// invite is ink. While the card stands the page head (which paints the same
// action) steps aside in app/plan/plan.css. "Who's in" and "Directions" are
// ink.

/** The id the crew block carries, so "Who's in" lands on it. */
const PLAN_CREW_ANCHOR = "crew";

/**
 * When the night starts, in the words a person would text: "Friday, 7pm",
 * "Saturday, 7:30pm". London time, because every plan is a London night.
 * Null when the plan has no readable start, so the card says nothing rather
 * than a wrong day.
 */
function planStartInWords(startTime: string): string | null {
  const parsed = Date.parse(startTime);
  if (!Number.isFinite(parsed)) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "long",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(new Date(parsed));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  const weekday = part("weekday");
  const hour = String(Number(part("hour")) || 12);
  const minute = part("minute");
  const period = part("dayPeriod").replace(/[\s.]/g, "").toLowerCase();
  if (!weekday || !period) return null;
  return `${weekday}, ${hour}${minute && minute !== "00" ? `:${minute}` : ""}${period}`;
}

type Cover = { imageUrl: string; kind: string; point: { lat: number; lng: number } | null };

function coverFromVenueBody(body: unknown, id: string): Cover | null {
  if (isNationalBaseVenueId(id)) {
    const pub = parseUkBaseRestoreResponse(body, id);
    return pub && pub.id === id ? { imageUrl: "", kind: pub.kind, point: { lat: pub.lat, lng: pub.lng } } : null;
  }
  if (!body || typeof body !== "object") return null;
  const venue = (body as { venue?: unknown }).venue;
  if (!venue || typeof venue !== "object") return null;
  const row = venue as { imageUrl?: unknown; kind?: unknown; latitude?: unknown; longitude?: unknown };
  return {
    imageUrl: typeof row.imageUrl === "string" ? directVenueImageUrl(row.imageUrl.trim()) : "",
    kind: typeof row.kind === "string" && row.kind ? row.kind : "pub",
    point: typeof row.latitude === "number" && Number.isFinite(row.latitude)
      && typeof row.longitude === "number" && Number.isFinite(row.longitude)
      ? { lat: row.latitude, lng: row.longitude }
      : null,
  };
}

/**
 * The first stop's own photograph, through the venue image path every pub
 * surface uses (VenueImage proxies a scraped photo and labels its source).
 * A pub with no photo, or a read that does not land, is the plain panel tinted
 * by the pub's kind, never a stranger's picture.
 */
function usePlanCover(venueId: string | null): Cover | null | undefined {
  const [cover, setCover] = useState<{ venueId: string; value: Cover | null } | null>(null);
  useEffect(() => {
    if (!venueId) return;
    const controller = new AbortController();
    void loadSurfaceJson<unknown>(
      `/api/${isNationalBaseVenueId(venueId) ? "uk-base" : "venue"}/${encodeURIComponent(venueId)}`,
      { signal: controller.signal, validate: () => true },
      (body) => {
        const value = coverFromVenueBody(body, venueId);
        setCover({ venueId, value });
      },
    ).then((outcome) => {
      if (outcome === "failed" && !controller.signal.aborted) {
        setCover({ venueId, value: null });
      }
    }).catch(() => {
      if (!controller.signal.aborted) setCover({ venueId, value: null });
    });
    return () => controller.abort();
  }, [venueId]);
  return cover && cover.venueId === venueId ? cover.value : undefined;
}

/**
 * Is this plan's night on right now? "on" is the same pointer Night mode reads.
 * The plan screen writes it (PlanActiveMark) once a member token's read lands,
 * so while that token or read is still on its way the card holds the Night
 * mode row ("pending") rather than growing by one. A restore or read that
 * fails, a seat with no role, or a pointer that could not be written ends the
 * wait at once.
 */
function usePlanOnTonight(planId: string, startTime: string | null): "on" | "pending" | "off" {
  const ref = useOwnedActivePlan();
  const { loading } = useAuth();
  const read = useMemberPlanReadStatus();
  const event = planCapabilityEvent(planId);
  return useSyncExternalStore(
    (onChange) => {
      const unsubscribe = subscribeActivePlan(onChange);
      window.addEventListener(event, onChange);
      const timer = window.setInterval(onChange, 60_000);
      return () => {
        unsubscribe();
        window.removeEventListener(event, onChange);
        window.clearInterval(timer);
      };
    },
    () => {
      const now = Date.now();
      if (ref && ref.id === planId && isPlanActiveNow(ref, now)) return "on";
      if (!startTime || !isPlanActiveNow({ id: planId, startTime, stopIndex: 0 }, now)) return "off";
      const { token, role } = parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(planId));
      if (!token) return planCapabilityOnItsWay(planId) ? "pending" : "off";
      if (role !== "host" && role !== "guest") return "off";
      return read === "reading" || (read === "ready" && loading) ? "pending" : "off";
    },
    () => "off",
  );
}

function PlanCardCover({
  planId,
  title,
  hasHostCover,
  firstStop,
  openStop,
  hasVisited,
  cover,
  onCoverChange,
}: {
  planId: string;
  title: string;
  hasHostCover: boolean | null;
  firstStop: PlanState["stops"][number] | null;
  openStop: PlanState["stops"][number] & { closure: string | null } | null;
  hasVisited: boolean;
  cover: Cover | null | undefined;
  onCoverChange: (planId: string, hasCover: boolean) => void;
}) {
  const placeholder = <div className="planCard__placeholder" aria-hidden="true" data-testid="plan-card-placeholder" />;
  const artworkFallback = <div className="planCard__placeholder" data-testid="plan-card-placeholder"><PlanCoverArtwork /></div>;

  return (
    <figure className="planCard__cover" data-kind={cover?.kind ?? "pub"}>
      {hasHostCover === null ? placeholder : hasHostCover ? null : cover === undefined && firstStop ? placeholder : cover?.imageUrl && firstStop ? (
        <VenueImage
          sources={[{ url: cover.imageUrl, provenance: "chain" }]}
          alt={`${firstStop.venueName}, the first stop`}
          fill
          frame="cover"
          fit="cover"
          unavailableFallback={artworkFallback}
          sizes="(max-width: 640px) 100vw, 560px"
          maxWidth={1080}
          credit="label"
          priority
        />
      ) : artworkFallback}
      <AccountTools planId={planId}>
        <PlanCoverPicker
          planId={planId}
          alt={`Cover photo for ${title}`}
          sizes="(max-width: 640px) 100vw, 560px"
          onCoverChange={(hasCover) => onCoverChange(planId, hasCover)}
        />
      </AccountTools>
      {openStop ? (
        <figcaption className="planCard__firstStop">
          {hasVisited ? "Next up" : "First up"}: {openStop.venueName}{openStop.closure ? ` · ${openStop.closure}` : null}
        </figcaption>
      ) : null}
    </figure>
  );
}

/**
 * An action still on its way holds its button's box, so the card never grows
 * when it lands. It is inert: no focus, no pointer and hidden from assistive
 * technology, so it never answers a hover as a button would.
 */
function pendingAction(slot: "planCard__primary" | "planCard__secondary"): string {
  return buttonVariants({ variant: "secondary", size: "large", className: slot });
}

function PlanCardHeading({ state }: { state: PlanState }) {
  const hoursNote = planNewYearHoursNote(state.plan.startTime);
  const when = planStartInWords(state.plan.startTime);
  const crew = state.crew.slice().sort((a, b) => a.joinedAt.localeCompare(b.joinedAt));
  return (
    <>
      {when ? <p className="planCard__when">{when}</p> : null}
      <h1 id="plan-card-title" className="planCard__title" tabIndex={-1}>{state.plan.title}</h1>
      {hoursNote ? <p className="planCard__when">{hoursNote}</p> : null}
      {crew.length ? (
        <ul className="planCard__crew" aria-label="Who's coming">
          {crew.map((member) => (
            <li key={member.id} className="planCard__handle">{member.name}</li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

export default function PlanCard({ planId, completed = false }: { planId: string; completed?: boolean }) {
  const [state, setState] = useAccountScopedState<PlanState>();
  const readPlan = useCallback((isActive: () => boolean) => {
    void readPlanMemberProjection(planId).then((body) => {
      if (!isActive()) return;
      const canonical = canonicalStateFromBody(body);
      if (canonical) setState(canonical);
      else if (isPlanPreviewProjection(body)) setState(null);
    });
  }, [planId, setState]);
  usePlanMemberRead(planId, readPlan);
  useEffect(() => {
    let active = true;
    const onConfirmed = (event: Event) => {
      if ((event as CustomEvent<{ planId?: string }>).detail?.planId !== planId) return;
      void readPlanMemberResult(planId, "refresh");
      readPlan(() => active);
    };
    window.addEventListener(NIGHT_CRAWL_STOP_CONFIRMED_EVENT, onConfirmed);
    return () => {
      active = false;
      window.removeEventListener(NIGHT_CRAWL_STOP_CONFIRMED_EVENT, onConfirmed);
    };
  }, [planId, readPlan]);
  const nightOn = usePlanOnTonight(planId, state?.plan.startTime ?? null);
  // Night mode needs an account (AccountTools), so a seat without one keeps the invite as its main button.
  const tonight = useAccountlessSeat(planId) ? "off" : nightOn;
  usePlanScheduledEnd(state?.plan.startTime);
  const onTonight = tonight === "on";
  const sentChatId = usePlanChatSent(planId);
  // The card leads with the stop the crew goes to next: the first one in route
  // order with no check-in or skip recorded. Before the night that is Stop 1.
  // Once every stop is done it stays on the last one and says nothing more.
  const orderedStops = state ? planStopsAhead(state, state.stops) : [];
  const visited = state ? planVisitedRevealPositions(state) : [];
  const openStop = orderedStops.find((stop) => !visited.includes(stop.position)) ?? null;
  const firstStop = orderedStops[0] ?? null;
  const cover = usePlanCover(firstStop?.venueId ?? null);
  const directionId = openStop && !openStop.closure ? openStop.venueId : null;
  const laterCover = usePlanCover(directionId === firstStop?.venueId ? null : directionId);
  const directionCover = directionId === firstStop?.venueId ? cover : laterCover;
  const [hostCover, setHostCover] = useState<{ planId: string; hasCover: boolean } | null>(null);
  const hasHostCover = hostCover?.planId === planId ? hostCover.hasCover : null;

  if (!state || completed || state.plan.status === "completed" || state.ending) return null;

  const engageNightMode = () => {
    window.dispatchEvent(new CustomEvent(NIGHT_CRAWL_ENGAGE_EVENT, { detail: { planId } }));
  };

  return (
    <section className="planCard" aria-labelledby="plan-card-title" data-testid="plan-card" data-tonight={tonight}>
      <PlanCardCover
        planId={planId}
        title={state.plan.title}
        hasHostCover={hasHostCover}
        firstStop={firstStop}
        openStop={openStop}
        hasVisited={visited.length > 0}
        cover={cover}
        onCoverChange={(id, hasCover) => setHostCover({ planId: id, hasCover })}
      />
      <div className="planCard__body">
        <PlanCardHeading state={state} />
        <div className="planCard__actions">
          {/* One coral: while the night is on, going out is the next thing to
              do, so Night mode leads and the invite steps back to ink. */}
          {onTonight ? (
            <Button type="button" size="large" className="planCard__primary" onClick={engageNightMode}>
              Night mode
            </Button>
          ) : tonight === "pending" ? (
            <span className={pendingAction("planCard__primary")} inert data-testid="plan-card-action-pending" />
          ) : null}
          <Button
            asChild
            variant={onTonight ? "secondary" : "primary"}
            size="large"
            className={tonight === "off" ? "planCard__primary" : "planCard__secondary"}
          >
            {sentChatId ? (
              <Link<string> href={planChatHref(sentChatId, planId)} prefetch={false}>Open the chat</Link>
            ) : (
              <a href="#share" onClick={(event) => { if (askToInviteMates(planId)) event.preventDefault(); }}>Invite friends</a>
            )}
          </Button>
          <Button asChild variant="secondary" size="large" className="planCard__secondary">
            <a href={`#${PLAN_CREW_ANCHOR}`}>Who&rsquo;s coming</a>
          </Button>
          {openStop && directionCover?.point ? (
            <Button asChild variant="secondary" size="large" className="planCard__secondary">
              <a
                href={venueDirectionsUrl(directionCover.point, null)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Directions to ${openStop.venueName}`}
              >
                Directions
              </a>
            </Button>
          ) : openStop && !openStop.closure && directionCover === undefined ? (
            <span className={pendingAction("planCard__secondary")} inert data-testid="plan-card-action-pending" />
          ) : null}
        </div>
        <SparePlacesDoor planId={planId} />
        <AccountTools planId={planId}><PlanRoundForecast planId={planId} stops={orderedStops} crew={state.crew} onPlan={setState} /></AccountTools>
      </div>
    </section>
  );
}
