import { planHost } from "@/lib/plan";
import type { Metadata, Route } from "next";
import Link from "next/link";
import SiteNav from "@/components/nav/SiteNav";
import { redirect } from "next/navigation";
import { cache } from "react";
import AskForInvite from "@/components/plan/AskForInvite";
import { pubPlacePhoto } from "@/components/listing/placePhotoRules";
import { buttonVariants } from "@/components/ui/buttonVariants";
import PlanInviteCard from "./PlanInviteCard";
import { inviteDetails } from "@/lib/planInviteDetails";
import { nightTakesNoReplies } from "@/lib/planNightOver.server";

import PlanShortlistGuest from "@/components/plan/PlanShortlistGuest";
import { readPlanShortlist } from "@/lib/planShortlistStore";
import type { PlanInviteRsvpSummary } from "@/lib/planInvite";
import { rsvpStore } from "@/lib/planInviteRsvpStore";
import { readPlanCover } from "@/lib/planCoverStore";
import { planStateResult, resolvePlanIdByInviteToken } from "@/lib/planStore";
import { openCrawlCrewIdForPlan, unlistedCrawlCrewIdForPlan } from "@/lib/openCrawlInvite.server";
import { CREW_MAX_MEMBERS } from "@/lib/crew";
import { crewPath, isCrewId } from "@/lib/socialCrewsUi";
import {
  buildPlanInviteLinkPreview,
  CANCELLED_INVITE_TITLE,
  loadInviteStops,
} from "@/lib/planInvitePreview.server";

import "./invite.css";
import "@/components/plan/planShortlist.css";

// The public invite page (Task: plan-invite-page): the warm, Partiful-style
// card a Plan's invite link opens on. A server component so the crawler gets
// real OG tags and the card renders with no client fetch — the token resolves
// to a plan id through a deliberate, token-scoped seam
// (resolvePlanIdByInviteToken), never the plan's own guarded RLS row.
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

async function loadReplies(planId: string): Promise<PlanInviteRsvpSummary | null> {
  try {
    return await rsvpStore().summarize(planId);
  } catch {
    return null;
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
    if (lookup.ok && lookup.expired) {
      return { title: CLOSED_TITLES.closed, description: "Open the map to find a pub.", robots: INVITE_ROBOTS };
    }
    return {
      title: "This invite link isn't valid",
      description: "Ask whoever sent it for a new link.",
      robots: INVITE_ROBOTS,
    };
  }

  const stateResult = await readInvitePlan(planId);
  const state = stateResult.ok ? stateResult.plan : null;
  if (stateResult.ok && !state) await followCrawl(planId);
  if (!state) {
    return {
      title: "This invite link isn't valid",
      description: "Ask whoever sent it for a new link.",
      robots: INVITE_ROBOTS,
    };
  }

  if (state.plan.status === "abandoned") {
    return { title: CANCELLED_INVITE_TITLE, description: "You don’t need to reply.", robots: INVITE_ROBOTS };
  }
  const shortlist = await readInviteShortlist(planId);
  if (shortlist.status !== "missing") {
    const available = shortlist.status === "found" && shortlist.inviteToken === token.toLowerCase()
      && !shortlist.expired;
    return {
      title: available ? "Group night invite" : "This invite link isn’t valid",
      description: available ? "Vote, or see the pub and time." : "Ask whoever sent it for a new link.",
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
const CLOSED_TITLES = {
  closed: "This plan has closed",
  expired: "This invite link has expired",
  cancelled: CANCELLED_INVITE_TITLE,
  invalid: "This invite link isn’t valid",
};

function ClosedInvite({ reason = "invalid" }: { reason?: keyof typeof CLOSED_TITLES }) {
  return (
    <>
      <SiteNav />
      <main id="main" className="invite invite--empty">
        <div className="invite__emptyCard">
          <h1 className="invite__emptyTitle">{CLOSED_TITLES[reason]}</h1>
          {reason === "expired" ? <AskForInvite /> : (
            <>
              {reason !== "closed" ? <p className="invite__emptyBody">
                {reason === "cancelled" ? "You don’t need to reply." : "Ask whoever sent it for a new link."}
              </p> : null}
              <Link className={buttonVariants({ size: "large", shape: "pill" })} href="/map" prefetch={false}>Open the map</Link>
            </>
          )}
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
        <h1 className="invite__emptyTitle">Couldn&rsquo;t load this invite</h1>
        <p className="invite__emptyBody">Try again in a moment.</p>
      </div>
    </main>
    </>
  );
}

export default async function PlanInvitePage({ params }: PageProps) {
  const { token } = await params;

  const lookup = await readInviteToken(token);
  if (!lookup.ok) return <InviteUnavailable />;
  // A Plan that no account took closes a few days after its night (lib/guestPlan.ts). Its link says so.
  if (!lookup.planId) {
    return <ClosedInvite reason={lookup.expired ? "closed" : "invalid"} />;
  }

  const stateResult = await readInvitePlan(lookup.planId);
  if (!stateResult.ok) return <InviteUnavailable />;
  if (!stateResult.plan) {
    return (await followCrawl(lookup.planId, token)) === "unavailable" ? <InviteUnavailable /> : <ClosedInvite />;
  }

  const state = stateResult.plan;
  if (state.plan.status === "abandoned") {
    return <ClosedInvite reason="cancelled" />;
  }
  const shortlist = await readInviteShortlist(lookup.planId);
  if (shortlist.status === "unavailable") return <InviteUnavailable />;
  if (shortlist.status === "found") {
    if (shortlist.inviteToken !== token.toLowerCase()) return <ClosedInvite />;
    if (shortlist.expired) return <ClosedInvite reason="expired" />;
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
  const [stops, rsvp, cover, over] = await Promise.all([
    loadInviteStops(state.stops, state.context),
    loadReplies(lookup.planId),
    readPlanCover(lookup.planId, { inviteToken: token }),
    nightTakesNoReplies(state),
  ]);
  const initial = { ...inviteDetails(state, stops, "initial"), over: over !== false };
  const meet = stops.find((stop) => stop.position === initial.meetingPosition);

  return (
    <>
      <SiteNav />
      <main id="main" className="invite">
        <PlanInviteCard
          key={token}
          token={token}
          initial={initial}
          meetingPhoto={meet ? { venueId: meet.venueId, photo: pubPlacePhoto(meet.venueId), url: meet.imageUrl } : null}
          hostHandle={planHost(state)?.name || "Your host"}
          roomForFriend={state.crew.length + 1 < CREW_MAX_MEMBERS}
          hasCover={Boolean(cover.ok && cover.coverId)}
          rsvp={rsvp}
        />
      </main>
    </>
  );
}
