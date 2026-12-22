"use client";

import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { Search, Share2 } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactElement, type ReactNode } from "react";

import HandleAvatar from "@/components/profile/HandleAvatar";
import PubRankCompareModal from "@/components/social/PubRankCompareModal";
import { authedActionFetch } from "@/lib/authedFetch";
import { crawlMeetingClosure } from "@/lib/crawlMeetingPlace";
import { londonDayKey } from "@/lib/londonHour";
import { parseMatesBoard } from "@/lib/matesBoard";
import { parseOpenCrawlListing, type OpenCrawlListing } from "@/lib/openCrawl";
import { discardBody } from "@/lib/responseBody";
import { crewPath } from "@/lib/socialCrewsUi";

import "./socialFeedLead.css";

type TonightPlan = OpenCrawlListing & { mine: boolean };

const TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "numeric", minute: "2-digit", hour12: true });

async function readJson(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await authedActionFetch(url, { cache: "no-store", credentials: "same-origin", signal }, { requiresIdentity: true });
  if (!response.ok) {
    discardBody(response);
    throw new Error(`${url} unavailable`);
  }
  return response.json();
}

type Tonight =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; plans: TonightPlan[]; hasMates: boolean };

/** Open crawls that start today in London and that you or a mate host. A failed read says so. */
function useTonightWithMates(enabled: boolean): { tonight: Tonight; retry: () => void } {
  const [tonight, setTonight] = useState<Tonight>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) {
      void Promise.resolve().then(() => setTonight({ status: "ready", plans: [], hasMates: false }));
      return;
    }
    const controller = new AbortController();
    void Promise.all([
      readJson("/api/social/mates-board", controller.signal),
      readJson("/api/open-crawls", controller.signal),
    ]).then(([boardBody, crawlBody]) => {
      if (controller.signal.aborted) return;
      const board = parseMatesBoard(boardBody);
      const answer = crawlBody as { status?: unknown; crawls?: unknown } | null;
      // "preview" means open crawls are not launched here, so there are none. "degraded" is a failed read.
      if (!board || (answer?.status !== "ready" && answer?.status !== "preview") || !Array.isArray(answer.crawls)) {
        setTonight({ status: "error" });
        return;
      }
      const self = board.rows.find((row) => row.self)?.handle;
      const mates = new Set(board.rows.filter((row) => !row.self).map((row) => row.handle));
      const today = londonDayKey(Date.now());
      const plans = answer.crawls
        .map(parseOpenCrawlListing)
        .filter((crawl): crawl is OpenCrawlListing =>
          crawl !== null && londonDayKey(Date.parse(crawl.startTime)) === today &&
          (crawl.hostHandle === self || mates.has(crawl.hostHandle)))
        .map((crawl) => ({ ...crawl, mine: crawl.hostHandle === self }))
        .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
      setTonight({ status: "ready", plans, hasMates: mates.size > 0 });
    }).catch(() => {
      if (!controller.signal.aborted) setTonight({ status: "error" });
    });
    return () => controller.abort();
  }, [attempt, enabled]);
  const retry = () => {
    setTonight({ status: "loading" });
    setAttempt((value) => value + 1);
  };
  return { tonight, retry };
}

/** Tonight's plans from you and your mates, with the invite beside them. Social's rail holds it, under the feed on a phone. */
export function SocialTonight({ loadMates }: { loadMates: boolean }) {
  const { tonight, retry } = useTonightWithMates(loadMates);
  const [inviteStatus, setInviteStatus] = useState("");

  async function inviteMates() {
    const url = new URL("/social", window.location.origin).toString();
    const text = "See your mates' pints and pub plans on PUBMAXX.";
    try {
      if (navigator.share) {
        await navigator.share({ title: "Join your mates on PUBMAXX", text, url });
        setInviteStatus("Invite shared.");
      } else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        setInviteStatus("Invite copied");
      }
    } catch (error) {
      if ((error as { name?: unknown } | null)?.name !== "AbortError") {
        setInviteStatus("Could not prepare the invite. Try copying the page link.");
      }
    }
  }

  if (!loadMates) return null;
  const plans = tonight.status === "ready" ? tonight.plans : [];
  return (
    <>
      {tonight.status === "error" ? (
        <section className="socialTonight" aria-labelledby="social-tonight-title">
          <h2 id="social-tonight-title">Tonight with your mates</h2>
          <div className="socialTonightNote" role="status">
            <b>Couldn&rsquo;t load tonight&rsquo;s plans</b>
            <button type="button" onClick={retry}>Try again</button>
          </div>
        </section>
      ) : plans.length > 0 ? (
        <section className="socialTonight" aria-labelledby="social-tonight-title">
          <h2 id="social-tonight-title">Tonight with your mates</h2>
          <ul>
            {plans.map((plan) => {
              const closure = crawlMeetingClosure(plan.meetingVenueId, plan.startTime);
              return (
              <li key={plan.crewId} className="socialTonightPlan">
                <p className="socialTonightHost">
                  <HandleAvatar handle={plan.hostHandle} size={32} className="socialTonightAvatar" />
                  <span>{plan.mine ? "You are hosting" : `@${plan.hostHandle} is hosting`}</span>
                </p>
                <h3>{plan.title}</h3>
                <p className="socialTonightMeta">
                  {plan.meetingVenueName} · {closure ? `${closure} · ` : null}<span className="socialTonightFigure">{TIME.format(new Date(plan.startTime))}</span>
                </p>
                <p className="socialTonightFoot">
                  <span><span className="socialTonightFigure">{plan.memberCount}</span> going</span>
                  <Link<string> prefetch={false} href={crewPath(plan.crewId)}>{plan.mine ? "Open" : "Ask to join"}</Link>
                </p>
              </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <div className="socialInviteRow">
        <button type="button" className="socialInviteButton" onClick={() => void inviteMates()}>
          <Share2 size={16} aria-hidden="true" /> Invite mates
        </button>
        {inviteStatus ? <p className="socialInviteStatus" role="status">{inviteStatus}</p> : null}
      </div>
    </>
  );
}

/** The head of the Feed, in the Beli Ledger order: search, Log a pub visit, the section tabs, stories, then the ask row. */
export default function SocialFeedLead({ ticketRef, compose, tabs, stories, viewerHandle, onMateQueryChange, loadMates = false, canRank, canSignIn, rankUnavailableReason, claimHandleHref }: {
  ticketRef: (target: HTMLDivElement | null) => void;
  compose?: ReactElement;
  tabs: ReactElement;
  stories?: ReactNode;
  viewerHandle: string | null;
  onMateQueryChange: (query: string) => void;
  loadMates?: boolean;
  canRank: boolean;
  canSignIn: boolean;
  rankUnavailableReason: string;
  claimHandleHref?: Route;
}) {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState("");
  const [searchStatus, setSearchStatus] = useState("");

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = searchQuery.trim();
    if (query.startsWith("@")) {
      if (!loadMates) {
        setSearchStatus("Sign in to search for mates.");
        return;
      }
      onMateQueryChange(query.slice(1));
      document.getElementById("social-friends")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (query) router.push<string>(`/map?q=${encodeURIComponent(query)}`);
  }

  return (
    <div className="socialFeedLead">
      <form className="socialFeedSearch" role="search" onSubmit={submitSearch}>
        <Search size={19} aria-hidden="true" />
        <input
          type="search"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.currentTarget.value)}
          placeholder="Search a pub or a mate"
          aria-label="Search a pub or a mate"
        />
      </form>
      {searchStatus ? <p className="socialInviteStatus" role="status">{searchStatus}</p> : null}
      {canRank && viewerHandle ? <div ref={ticketRef} className="socialFirstStop" /> : null}
      <PubRankCompareModal canRank={canRank} canSignIn={canSignIn} unavailableReason={rankUnavailableReason} claimHandleHref={claimHandleHref} />
      {tabs}
      {stories}
      {compose ? (
        <div className="socialAskRow">
          {viewerHandle ? <HandleAvatar handle={viewerHandle} size={40} className="socialAskAvatar" /> : null}
          {compose}
        </div>
      ) : null}
    </div>
  );
}
