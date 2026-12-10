import type { Metadata, Route } from "next";
import type { CSSProperties } from "react";
import Link from "next/link";
import SiteNav from "@/components/nav/SiteNav";
import { redirect } from "next/navigation";
import { cache } from "react";

import RouteThumbnail from "@/app/crawls/RouteThumbnail";
import WalkFrame from "./WalkFrame";
import InvitePageView from "@/components/plan/InvitePageView";
import { PintPriceBadge } from "@/components/PriceBadge";

import PlanShortlistGuest from "@/components/plan/PlanShortlistGuest";
import { readPlanShortlist } from "@/lib/planShortlistStore";
import PlanInviteCalendar from "@/components/plan/PlanInviteCalendar";
import PlanInviteRsvp from "@/components/plan/PlanInviteRsvp";
import InviteMeetingChange from "@/components/plan/InviteMeetingChange";
import VenueImage from "@/components/media/VenueImage";
import PlanCoverArtwork from "@/components/plan/PlanCoverArtwork";
import type { PlanInviteRsvpSummary } from "@/lib/planInvite";
import { reactionStore, rsvpStore } from "@/lib/planInviteRsvpStore";
import type { PlanDTO } from "@/lib/plan";
import { readPlanCover } from "@/lib/planCoverStore";
import { numberPlanStops } from "@/lib/planStopNumbers";
import { planStateResult, resolvePlanIdByInviteToken } from "@/lib/planStore";
import type { ReactionSummary } from "@/lib/reactions";
import { venueDirectionsUrl } from "@/lib/venueJourney";
import { planAlcoholOptionalInviteLine } from "@/lib/planAlcoholOptional";
import { openCrawlCrewIdForPlan, unlistedCrawlCrewIdForPlan } from "@/lib/openCrawlInvite.server";
import { crewPath, isCrewId } from "@/lib/socialCrewsUi";
import {
  buildPlanInviteLinkPreview,
  inviteCostPerHead,
  inviteUsesPintPrices,
  loadInviteStops,
} from "@/lib/planInvitePreview.server";
import { formatPlanStartLabel } from "@/lib/planPresentation";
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
// The RSVP write (a signed-in account with a handle) lives at
// app/api/invite/[token]/rsvp/route.ts; this page only reads. Anyone with the
// link sees the crawl and the guest list.
//
// Classic Plans keep their RSVP. A published crawl uses the Crew's
// admission flow. An unlisted crawl still needs the current invite token.

const readInviteToken = cache(resolvePlanIdByInviteToken);
const readInvitePlan = cache(planStateResult);
const readInviteShortlist = cache(readPlanShortlist);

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

function canAddInviteToCalendar(plan: PlanDTO, now = Date.now()): boolean {
  return !isPlanTerminal(plan.status) && Date.parse(plan.startTime) > now;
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

// A bearer invite identifies one crew's night, so every branch stays noindex.
const INVITE_ROBOTS = {
  index: false,
  follow: true,
  googleBot: { index: false, follow: true },
} as const;

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { token } = await params;
  const lookup = await readInviteToken(token);
  const planId = lookup.ok ? lookup.planId : null;
  if (!planId) {
    return {
      title: "This invite link isn't valid",
      description: "This PUBMAXX invite couldn't be found.",
      robots: INVITE_ROBOTS,
    };
  }

  const stateResult = await readInvitePlan(planId);
  const state = stateResult.ok ? stateResult.plan : null;
  if (stateResult.ok && !state) await followCrawl(planId);
  if (!state) {
    return {
      title: "This invite link isn't valid",
      description: "This PUBMAXX invite couldn't be found.",
      robots: INVITE_ROBOTS,
    };
  }

  const shortlist = await readInviteShortlist(planId);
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
  const preview = await buildPlanInviteLinkPreview(state);
  const { description } = preview;
  const title = preview.metadataTitle;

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

  const lookup = await readInviteToken(token);
  if (!lookup.ok) return <InviteUnavailable />;
  if (!lookup.planId) return <InviteNotFound />;

  const stateResult = await readInvitePlan(lookup.planId);
  if (!stateResult.ok) return <InviteUnavailable />;
  if (!stateResult.plan) {
    return (await followCrawl(lookup.planId, token)) === "unavailable" ? <InviteUnavailable /> : <InviteNotFound />;
  }

  const state = stateResult.plan;
  const shortlist = await readInviteShortlist(lookup.planId);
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
  const [stops, summaries, cover] = await Promise.all([
    loadInviteStops(state.stops),
    loadInitialSummaries(lookup.planId),
    readPlanCover(lookup.planId, { inviteToken: token }),
  ]);

  const hostHandle = state.crew[0]?.name || "Your host";
  const startLabel = formatPlanStartLabel(state.plan.startTime, "long");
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
  const usesPintPrices = inviteUsesPintPrices(state);
  const costPerHead = inviteCostPerHead(state, stops);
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
          {state.plan.note ? <p className="invite__softNote">{state.plan.note}</p> : null}
          {meet ? (
            <div className="invite__meet">
              <InviteMeetingChange key={lookup.planId} planId={lookup.planId} venueId={meet.venueId} startTime={state.plan.startTime} />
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
          {costPerHead ? <p className="invite__spend">{costPerHead}</p> : null}
          {costPerHead ? <p className="invite__softNote">{usesPintPrices ? "One pint per person at each stop." : "One drink per person at each stop."}</p> : null}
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
          {cover.ok && cover.coverId ? <div
            className="invite__cover"
            role="img"
            aria-label={`${state.plan.title} crawl cover`}
            style={{ "--invite-cover-image": `url("/api/plans/${encodeURIComponent(lookup.planId)}/cover?invite=${encodeURIComponent(token)}")` } as CSSProperties}
          /> : meet?.imageUrl ? <div className="invite__cover invite__cover--photo" role="img" aria-label={`${meet.venueName} photo`}>
            <VenueImage className="invite__coverPhoto" sources={[{ url: meet.imageUrl, provenance: "chain" }]} alt={`${meet.venueName}`} fill sizes="(max-width: 640px) 100vw, 560px" maxWidth={1080} credit="icon" priority />
          </div> : <div className="invite__cover invite__cover--art" role="img" aria-label={`${state.plan.title} crawl cover`}><PlanCoverArtwork /></div>}
        </header>

        <section className="invite__reply" aria-labelledby="invite-reply-heading">
          <h2 id="invite-reply-heading">Can you make it?</h2>
          <PlanInviteRsvp
            token={token}
            planId={lookup.planId}
            initialRsvp={summaries.rsvp}
            initialReactions={summaries.reactions}
            venueIds={stops.map((stop) => stop.venueId)}
            anchorVenueId={state.plan.anchorVenueId}
          />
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
            <WalkFrame>
              <RouteThumbnail
                walk
                className="invite__thumb"
                points={routePoints}
                stopNumbers={routeStops.map((entry) => entry.number)}
                label={`Route shape for ${state.plan.title}`}
              />
              <p className="invite__thumbNote">
                Straight lines between stops, not a walking route.
              </p>
            </WalkFrame>
          ) : null}
        </div>
        <InvitePageView hasRsvps={summaries.rsvp.guests.length > 0} />
      </div>
    </main>
    </>
  );
}
