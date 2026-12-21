import type { Metadata, Route } from "next";
import Link from "next/link";
import SiteNav from "@/components/nav/SiteNav";
import { redirect } from "next/navigation";
import { cache } from "react";
import PlanInviteCard from "./PlanInviteCard";
import { inviteDetails } from "@/lib/planInviteDetails";

import PlanShortlistGuest from "@/components/plan/PlanShortlistGuest";
import { readPlanShortlist } from "@/lib/planShortlistStore";
import type { PlanInviteRsvpSummary } from "@/lib/planInvite";
import { reactionStore, rsvpStore } from "@/lib/planInviteRsvpStore";
import { readPlanCover } from "@/lib/planCoverStore";
import { planStateResult, resolvePlanIdByInviteToken } from "@/lib/planStore";
import type { ReactionSummary } from "@/lib/reactions";
import { openCrawlCrewIdForPlan, unlistedCrawlCrewIdForPlan } from "@/lib/openCrawlInvite.server";
import { crewPath, isCrewId } from "@/lib/socialCrewsUi";
import {
  buildPlanInviteLinkPreview,
  loadInviteStops,
} from "@/lib/planInvitePreview.server";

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

async function loadInitialSummaries(
  planId: string,
): Promise<{ rsvp: PlanInviteRsvpSummary; rsvpAvailable: boolean; reactions: ReactionSummary }> {
  const [rsvp, reactions] = await Promise.allSettled([
    Promise.resolve().then(() => rsvpStore().summarize(planId)),
    Promise.resolve().then(() => reactionStore().summarize(planId, "")),
  ]);
  return {
    rsvp: rsvp.status === "fulfilled" ? rsvp.value : { counts: { going: 0, maybe: 0 }, guests: [] },
    rsvpAvailable: rsvp.status === "fulfilled",
    reactions: reactions.status === "fulfilled" ? reactions.value : { counts: {}, mine: [] },
  };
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
        <Link className="invite__primary" href="/map" prefetch={false}>
          Open the map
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

  return (
    <>
      <SiteNav />
      <main id="main" className="invite">
        <PlanInviteCard
          key={token}
          token={token}
          initial={inviteDetails(state, stops, "initial")}
          hostHandle={state.crew[0]?.name || "Your host"}
          hasCover={Boolean(cover.ok && cover.coverId)}
          summaries={summaries}
        />
      </main>
    </>
  );
}
