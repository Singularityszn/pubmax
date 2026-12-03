import type { Metadata, Route } from "next";
import Link from "next/link";
import SiteNav from "@/components/nav/SiteNav";
import { redirect } from "next/navigation";

import RouteThumbnail from "@/app/crawls/RouteThumbnail";
import InvitePageView from "@/components/plan/InvitePageView";
import { PintPriceBadge } from "@/components/PriceBadge";

import { venueListedPint, type VenueListedPint } from "@/lib/venueListedPint";
import PlanShortlistGuest from "@/components/plan/PlanShortlistGuest";
import { readPlanShortlist } from "@/lib/planShortlistStore";
import PlanInviteCalendar from "@/components/plan/PlanInviteCalendar";
import PlanInviteRsvp from "@/components/plan/PlanInviteRsvp";
import type { PlanInviteRsvpSummary } from "@/lib/planInvite";
import { reactionStore, rsvpStore } from "@/lib/planInviteRsvpStore";
import { PLAN_STOP_MAX, type PlanDTO, type PlanStopDTO } from "@/lib/plan";
import { numberPlanStops } from "@/lib/planStopNumbers";
import { planStateResult, resolvePlanIdByInviteToken } from "@/lib/planStore";
import type { ReactionSummary } from "@/lib/reactions";
import {
  formatPlanInviteSpendBand,
  planInviteSpendBandFromListedPrices,
  type PlanInviteSpendBand,
} from "@/lib/shareArtifacts";
import { lookupVenueDetail } from "@/lib/venueDetailIndex";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { planAlcoholOptionalInviteLine } from "@/lib/planAlcoholOptional";
import { openCrawlCrewIdForPlan, unlistedCrawlCrewIdForPlan } from "@/lib/openCrawlInvite.server";
import { crewPath, isCrewId } from "@/lib/socialCrewsUi";
import { buildInvitePrivacyPreview } from "@/lib/invitePrivacyPreview";
import { isPlanTerminal } from "@/lib/planTerminal";

import "./invite.css";
import "@/components/plan/planShortlist.css";

// The public invite page (Task: plan-invite-page): the warm, Partiful-style
// card a Plan's invite link opens on. A server component so the crawler gets
// real OG tags and the card renders with no client fetch — the token resolves
// to a plan id through a deliberate, token-scoped seam
// (resolvePlanIdByInviteToken), never the plan's own guarded RLS row. Social
// proof (RSVP + reactions) mounts as a client island below the static card.
//
// Handle-free RSVP write and host-only removal already live at
// app/api/invite/[token]/rsvp/route.ts; this page only reads.
//
// Classic Plans keep their guest RSVP. A published crawl uses the Crew's
// admission flow. An unlisted crawl still needs the current invite token.

type PageProps = {
  params: Promise<{ token: string }>;
};

/**
 * Open crawls redirect without a token. Unlisted crawls redirect only when the
 * caller supplies the validated invite token, which the destination checks again.
 * The Plan ID lets a Going guest's browser claim its seat under the Plan's
 * cookie path.
 */
async function followCrawl(planId: string, token?: string): Promise<"unavailable" | "none"> {
  const crew = await openCrawlCrewIdForPlan(planId);
  if (!crew.ok) return "unavailable";
  if (crew.crewId && isCrewId(crew.crewId)) {
    const crawlPath: string = `${crewPath(crew.crewId)}?plan=${planId}`;
    redirect<string>(crawlPath as Route);
  }
  if (!token) return "none";
  const unlisted = await unlistedCrawlCrewIdForPlan(planId);
  if (!unlisted.ok) return "unavailable";
  if (unlisted.crewId && isCrewId(unlisted.crewId)) {
    const sharePath: string = `${crewPath(unlisted.crewId)}?share=${encodeURIComponent(token.toLowerCase())}&plan=${planId}`;
    redirect<string>(sharePath as Route);
  }
  return "none";
}

type InviteStop = {
  venueId: string;
  venueName: string;
  position: number;
  listedPint: VenueListedPint | null;
  coordinates: [number, number] | null;
  address: string | null;
};

// The visible invite needs a date because the link may be opened days before
// the event.
function formatStartLabel(startTime: string): string {
  const parsed = Date.parse(startTime);
  if (!Number.isFinite(parsed)) return "Time to be confirmed";
  const date = new Date(parsed);
  const day = date.toLocaleDateString("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    day: "numeric",
    month: "long",
  });
  const time = date.toLocaleTimeString("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${day}, ${time}`;
}

function canAddInviteToCalendar(plan: PlanDTO, now = Date.now()): boolean {
  return !isPlanTerminal(plan.status) && Date.parse(plan.startTime) > now;
}

// Bounded to PLAN_STOP_MAX (a Plan never exceeds it, but the slice is a
// defensive floor). A venue lookup that fails ("unavailable") keeps the stop's
// own trusted name from the Plan record but drops its price, address and route
// point rather than guessing any of them.
async function loadStops(stops: PlanStopDTO[]): Promise<InviteStop[]> {
  const ordered = [...stops].sort((a, b) => a.position - b.position).slice(0, PLAN_STOP_MAX);
  const details = await Promise.all(
    ordered.map(async (stop) => ({ stop, detail: await lookupVenueDetail(stop.venueId) })),
  );
  return details.map(({ stop, detail }) => {
    const venue = detail.status === "found" ? detail.venue : null;
    return {
      venueId: stop.venueId,
      venueName: stop.venueName,
      position: stop.position,
      listedPint: venue ? venueListedPint(venue) : null,
      coordinates: venue ? ([venue.longitude, venue.latitude] as [number, number]) : null,
      address: venue?.address.trim() || null,
    };
  });
}

const EMPTY_SUMMARIES: { rsvp: PlanInviteRsvpSummary; reactions: ReactionSummary } = {
  rsvp: { counts: { going: 0, maybe: 0 }, guests: [] },
  reactions: { counts: {}, mine: [] },
};

// Never blocks the card: an RSVP/reaction read failure falls back to an honest
// zero state rather than taking the whole invite down.
async function loadInitialSummaries(
  planId: string,
): Promise<{ rsvp: PlanInviteRsvpSummary; reactions: ReactionSummary }> {
  try {
    const [rsvp, reactions] = await Promise.all([
      rsvpStore().summarize(planId),
      // Empty submitter hash: this is the server-rendered aggregate read, not
      // one guest's device — "mine" stays empty until the client island fetches
      // with the real device id.
      reactionStore().summarize(planId, ""),
    ]);
    return { rsvp, reactions };
  } catch {
    return EMPTY_SUMMARIES;
  }
}

function inviteSpendBand(stops: readonly InviteStop[]): PlanInviteSpendBand | null {
  return planInviteSpendBandFromListedPrices(stops.map((stop) => stop.listedPint?.priceGbp));
}

// A bearer invite identifies one crew's night, so every branch stays noindex.
// Crawlers can still read the page. Redact link metadata separately because
// unfurlers can ignore robots.
const INVITE_ROBOTS = {
  index: false,
  follow: true,
  googleBot: { index: false, follow: true },
} as const;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { token } = await params;
  const lookup = await resolvePlanIdByInviteToken(token);
  const planId = lookup.ok ? lookup.planId : null;
  if (!planId) {
    return {
      title: "This invite link isn't valid",
      description: "This PUBMAXX invite couldn't be found.",
      robots: INVITE_ROBOTS,
    };
  }

  const stateResult = await planStateResult(planId);
  const state = stateResult.ok ? stateResult.plan : null;
  if (stateResult.ok && !state) await followCrawl(planId);
  if (!state) {
    return {
      title: "This invite link isn't valid",
      description: "This PUBMAXX invite couldn't be found.",
      robots: INVITE_ROBOTS,
    };
  }

  const shortlist = await readPlanShortlist(planId);
  if (shortlist.status !== "missing") {
    const available = shortlist.status === "found" && shortlist.inviteToken === token.toLowerCase()
      && !shortlist.expired;
    return {
      title: available ? "Group night invite" : "Group night invite unavailable",
      description: available ? "Open the invite to vote or see the confirmed pub and time." : "Ask the organiser for a new link.",
      robots: INVITE_ROBOTS,
      referrer: "no-referrer",
      openGraph: { title: "Group night invite", images: ["/og.png"] },
    };
  }
  const preview = buildInvitePrivacyPreview(state);
  const title = preview.areaName ?? "You’re invited";
  const description = `${preview.stopCount} stops · First pint ${preview.startLabel}. Join the crew to see the route`;

  // opengraph-image.tsx sits beside this route, so Next auto-attaches it.
  return {
    title,
    description,
    robots: INVITE_ROBOTS,
    openGraph: {
      title,
      description,
      type: "website",
      url: `/invite/${token}`,
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}

// ── Empty states ─────────────────────────────────────────────────────────────
function InviteNotFound({ expired = false }: { expired?: boolean }) {
  return (
    <>
    <SiteNav />
    <main id="main" className="invite invite--empty">
      <div className="invite__emptyCard">
        <p className="invite__eyebrow">Invite</p>
        <h1 className="invite__emptyTitle">{expired ? "This invite link has expired" : "This invite link isn’t valid"}</h1>
        <p className="invite__emptyBody">{expired ? "Ask the organiser for a new shortlist." : "Ask the person who sent it for a fresh link."}</p>
        <Link className="invite__primary" href="/plan" prefetch={false}>
          Start your own plan
        </Link>
      </div>
    </main>
    </>
  );
}

function InviteUnavailable() {
  return (
    <>
    <SiteNav />
    <main id="main" className="invite invite--empty">
      <div className="invite__emptyCard">
        <p className="invite__eyebrow">Invite</p>
        <h1 className="invite__emptyTitle">This invite isn&rsquo;t available right now</h1>
        <p className="invite__emptyBody">Try the link again shortly.</p>
      </div>
    </main>
    </>
  );
}

export default async function PlanInvitePage({ params }: PageProps) {
  const { token } = await params;

  const lookup = await resolvePlanIdByInviteToken(token);
  if (!lookup.ok) return <InviteUnavailable />;
  if (!lookup.planId) return <InviteNotFound />;

  const stateResult = await planStateResult(lookup.planId);
  if (!stateResult.ok) return <InviteUnavailable />;
  if (!stateResult.plan) {
    return (await followCrawl(lookup.planId, token)) === "unavailable" ? <InviteUnavailable /> : <InviteNotFound />;
  }

  const state = stateResult.plan;
  const shortlist = await readPlanShortlist(lookup.planId);
  if (shortlist.status === "unavailable") return <InviteUnavailable />;
  if (shortlist.status === "found") {
    if (shortlist.inviteToken !== token.toLowerCase()) return <InviteNotFound />;
    if (shortlist.expired) return <InviteNotFound expired />;
    return (
      <>
        <SiteNav />
        <main id="main" className="invite">
          <div className="invite__mat">
            <PlanShortlistGuest key={token} initial={shortlist.view} title={state.plan.title} token={token} planId={lookup.planId} />
          </div>
        </main>
      </>
    );
  }
  const [stops, summaries] = await Promise.all([
    loadStops(state.stops),
    loadInitialSummaries(lookup.planId),
  ]);

  const hostHandle = state.crew[0]?.name || "Your host";
  const startLabel = formatStartLabel(state.plan.startTime);
  const alcoholOptionalLine = planAlcoholOptionalInviteLine({
    title: state.plan.title,
    context: state.context,
  });
  // Each drawn point keeps its place in the stop list, so the pin numbers match
  // the numbered stops below even when a stop has no coordinates.
  // The numbers are the plan card's: the first stop is 1 (lib/planStopNumbers).
  const numbered = numberPlanStops(stops);
  const routeStops = numbered.flatMap((stop) =>
    stop.coordinates ? [{ point: stop.coordinates, number: stop.number }] : [],
  );
  const routePoints = routeStops.map((entry) => entry.point);
  const spendBand = inviteSpendBand(stops);
  // Where to meet is the first stop in route order. The directions link names
  // the pub only, so it sends the guest's position nowhere.
  const meet = numbered[0] ?? null;

  return (
    <>
    <SiteNav />
    <main id="main" className="invite">
      <div className="invite__mat invite__mat--plan">
        <header className="invite__host">
          <div className="invite__kicker">
            <span className="invite__edition">You&rsquo;re invited</span>
          </div>
          <p className="invite__eyebrow">Hosted by {hostHandle}</p>
          <h1 className="invite__title">{state.plan.title}</h1>
          <p className="invite__start">{startLabel}</p>
          {meet ? (
            <div className="invite__meet">
              <p className="invite__meetName">Meet at {meet.venueName}</p>
              {meet.address ? <p className="invite__meetAddress">{meet.address}</p> : null}
              {meet.coordinates ? (
                <a
                  className="invite__meetDirections"
                  href={venueDirectionsUrl({ lat: meet.coordinates[1], lng: meet.coordinates[0] }, null)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open directions
                </a>
              ) : null}
            </div>
          ) : null}
          {spendBand ? <p className="invite__spend">{formatPlanInviteSpendBand(spendBand)}</p> : null}
          {alcoholOptionalLine ? (
            <p className="invite__softNote">{alcoholOptionalLine}</p>
          ) : null}
          {canAddInviteToCalendar(state.plan) ? (
            <PlanInviteCalendar
              startTime={state.plan.startTime}
              plan={{
                id: state.plan.id,
                title: state.plan.title,
                stops: numbered.map(({ venueName, address }) => ({
                  name: venueName,
                  address: address ?? undefined,
                })),
              }}
            />
          ) : null}
        </header>

        <section className="invite__reply" aria-labelledby="invite-reply-heading">
          <h2 id="invite-reply-heading">Can you make it?</h2>
          <PlanInviteRsvp
            token={token}
            planId={lookup.planId}
            initialRsvp={summaries.rsvp}
            initialReactions={summaries.reactions}
            venueIds={stops.map((stop) => stop.venueId)}
          />
          <p className="invite__softNote">
            Join while signed in with a claimed handle, and you and the host
            connect in your lot.
          </p>
        </section>

        <div className="invite__route">
          <ol className="invite__stops invite__timeline" aria-label="The stops">
            {numbered.map((stop) => (
              <li className="invite__stop" key={`${stop.position}-${stop.venueId}`}>
                <span className="invite__stopPosition">{stop.number}</span>
                <div className="invite__stopName">
                  <span>{stop.venueName}</span>

                </div>
                {stop.listedPint ? (
                  <PintPriceBadge className="invite__stopPrice" priceGbp={stop.listedPint.priceGbp} venueId={stop.venueId} />
                ) : null}
              </li>
            ))}
          </ol>

          {routePoints.length >= 2 ? (
            <div className="invite__thumbFrame">
              <RouteThumbnail
                className="invite__thumb"
                points={routePoints}
                stopNumbers={routeStops.map((entry) => entry.number)}
                label={`Route shape for ${state.plan.title}`}
              />
              <p className="invite__thumbNote">
                Straight lines between stops, not a walking route.
              </p>
            </div>
          ) : null}
        </div>
        <InvitePageView hasRsvps={summaries.rsvp.guests.length > 0} />
      </div>
    </main>
    </>
  );
}
