"use client";

import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { ICON_SIZE } from "@/lib/iconScale";
import { Search, X } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactElement, type ReactNode } from "react";

import HandleAvatar from "@/components/profile/HandleAvatar";
import PubRankCompareModal from "@/components/social/PubRankCompareModal";
import { authedActionFetch } from "@/lib/authedFetch";
import { crawlMeetingClosure } from "@/lib/crawlMeetingPlace";
import { londonDayKey } from "@/lib/londonHour";
import { MATE_NAMES_PATH, parseMateNames } from "@/lib/matesBoard";
import { parseOpenCrawlListing, type OpenCrawlListing } from "@/lib/openCrawl";
import { discardBody } from "@/lib/responseBody";
import { crewPath } from "@/lib/socialCrewsUi";
import { socialLazy } from "./SocialLazy";

import "./socialFeedLead.css";

const SocialSearchResults = socialLazy(() => import("@/components/social/SocialSearchResults"), "Search results", <p role="status">Searching…</p>);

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
      readJson(MATE_NAMES_PATH, controller.signal),
      readJson("/api/open-crawls", controller.signal),
    ]).then(([boardBody, crawlBody]) => {
      if (controller.signal.aborted) return;
      const board = parseMateNames(boardBody);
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

/** Tonight's plans from you and your mates. Social's rail holds it, under the feed on a phone. */
export function SocialTonight({ loadMates }: { loadMates: boolean }) {
  const { tonight, retry } = useTonightWithMates(loadMates);
  if (!loadMates) return null;
  const plans = tonight.status === "ready" ? tonight.plans : [];
  return (
    <>
      {tonight.status === "error" ? (
        <section className="socialTonight" aria-labelledby="social-tonight-title">
          <h2 id="social-tonight-title">Tonight with your friends</h2>
          <div className="socialTonightNote" role="status">
            <b>Couldn&rsquo;t load tonight&rsquo;s plans</b>
            <button type="button" onClick={retry}>Try again</button>
          </div>
        </section>
      ) : plans.length > 0 ? (
        <section className="socialTonight" aria-labelledby="social-tonight-title">
          <h2 id="social-tonight-title">Tonight with your friends</h2>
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
                  <Link<string> prefetch={false} href={crewPath(plan.crewId)}>{plan.mine ? "Open" : "View crawl"}</Link>
                </p>
              </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </>
  );
}

/** The head of the Feed, in a photo app's order: one bar (post, refresh, the page name, search, log a visit), then the stories. */
export default function SocialFeedLead({ compose, refresh, name, stories, viewerHandle, onMateSearch, loadMates = false, pending = false, canRank, rankUnavailableReason, claimHandleHref }: {
  compose?: ReactElement;
  refresh?: ReactNode;
  /** Printed in the bar when the page heading is for screen readers only. */
  name: string | null;
  stories?: ReactNode;
  viewerHandle: string | null;
  onMateSearch: (query: string) => void;
  loadMates?: boolean;
  /** The account has not answered yet, so there is nothing to explain. */
  pending?: boolean;
  canRank: boolean;
  rankUnavailableReason: string;
  claimHandleHref?: Route;
}) {
  const router = useRouter();
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchStatus, setSearchStatus] = useState("");
  const [searched, setSearched] = useState("");

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = searchQuery.trim();
    if (query.startsWith("@")) {
      if (!loadMates) {
        setSearchStatus("Sign in to search for friends.");
        return;
      }
      onMateSearch(query.slice(1));
      return;
    }
    // Only a signed-in reader can look people up. Everybody else searches pubs.
    if (loadMates) setSearched(query);
    else if (query) router.push<string>(`/map?q=${encodeURIComponent(query)}`);
  }

  const network = canRank && viewerHandle !== null;
  const rank = <PubRankCompareModal compact={network} canRank={canRank} unavailableReason={rankUnavailableReason} claimHandleHref={claimHandleHref} />;
  return (
    <div className="socialFeedLead">
      <div className="socialFeedBar">
        <div className="socialFeedBarSide">
          {compose ? <div className="socialAskRow">{compose}</div> : null}
          {refresh}
        </div>
        <span className="socialFeedBarName" aria-hidden="true">{name}</span>
        <div className="socialFeedBarSide">
          <button type="button" className="socialBarButton" aria-label={searchOpen ? "Close search" : "Search"} aria-expanded={searchOpen}
            onClick={() => { setSearchOpen(!searchOpen); setSearchStatus(""); setSearched(""); }}>
            {searchOpen ? <X size={ICON_SIZE.large} aria-hidden="true" /> : <Search size={ICON_SIZE.large} aria-hidden="true" />}
          </button>
          {network ? rank : null}
        </div>
      </div>
      {searchOpen ? (
        <form className="socialFeedSearch" role="search" onSubmit={submitSearch}>
          <Search size={ICON_SIZE.inline} aria-hidden="true" />
          <input
            autoFocus
            type="search"
            value={searchQuery}
            onChange={(event) => { setSearchQuery(event.currentTarget.value); setSearched(""); }}
            placeholder={loadMates ? "Name or pub" : "Pub"}
            aria-label={loadMates ? "Search people or pubs" : "Search pubs"}
          />
        </form>
      ) : null}
      {searchOpen && searched ? <SocialSearchResults key={searched} query={searched} /> : null}
      {searchStatus ? <p className="socialInviteStatus" role="status">{searchStatus}</p> : null}
      {network || pending ? null : rank}
      {network ? <div className="socialFeedStories">{stories}</div> : null}
    </div>
  );
}
