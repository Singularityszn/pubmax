"use client";

import Link from "next/link";
import { Plus } from "lucide-react";
import { useEffect, useState, type ReactElement } from "react";

import HandleAvatar from "@/components/profile/HandleAvatar";
import { authedActionFetch } from "@/lib/authedFetch";
import { ICON_SIZE } from "@/lib/iconScale";
import { londonDayKey } from "@/lib/londonHour";
import { parseMatesBoard } from "@/lib/matesBoard";
import { parseOpenCrawlListing, type OpenCrawlListing } from "@/lib/openCrawl";
import { discardBody } from "@/lib/responseBody";
import { crewPath } from "@/lib/socialCrewsUi";
import { askToRankAPub } from "@/lib/socialPubRankings";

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

/** Open crawls that start today in London and that you or a mate host. Nothing when either read fails. */
function useTonightWithMates(): TonightPlan[] {
  const [plans, setPlans] = useState<TonightPlan[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      readJson("/api/social/mates-board", controller.signal),
      readJson("/api/open-crawls", controller.signal),
    ]).then(([boardBody, crawlBody]) => {
      const board = parseMatesBoard(boardBody);
      const raw = (crawlBody as { crawls?: unknown } | null)?.crawls;
      if (!board || !Array.isArray(raw) || controller.signal.aborted) return;
      const self = board.rows.find((row) => row.self)?.handle;
      const mates = new Set(board.rows.filter((row) => !row.self).map((row) => row.handle));
      const today = londonDayKey(Date.now());
      const tonight = raw
        .map(parseOpenCrawlListing)
        .filter((crawl): crawl is OpenCrawlListing =>
          crawl !== null && londonDayKey(Date.parse(crawl.startTime)) === today &&
          (crawl.hostHandle === self || mates.has(crawl.hostHandle)))
        .map((crawl) => ({ ...crawl, mine: crawl.hostHandle === self }))
        .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
      setPlans(tonight);
    }).catch(() => {});
    return () => controller.abort();
  }, []);
  return plans;
}

/** The head of the Feed: rank a pub, the compose door beside it, then your mates' plans for tonight when there are any. */
export default function SocialFeedLead({ compose }: { compose: ReactElement }) {
  const plans = useTonightWithMates();
  return (
    <div className="socialFeedLead">
      <div className="socialFeedLeadRow">
      <button type="button" className="socialRankCard" onClick={askToRankAPub}>
        <span className="socialRankCardDisc" aria-hidden="true">
          <Plus size={ICON_SIZE.large} />
        </span>
        <span className="socialRankCardText">
          <b>Rank a pub</b>
          <small>Pick which you liked more, and your list sorts itself.</small>
        </span>
      </button>
      {compose}
      </div>
      {plans.length ? (
        <section className="socialTonight" aria-labelledby="social-tonight-title">
          <h2 id="social-tonight-title">Tonight with your mates</h2>
          <ul>
            {plans.map((plan) => (
              <li key={plan.crewId} className="socialTonightPlan">
                <p className="socialTonightHost">
                  <HandleAvatar handle={plan.hostHandle} size={28} className="socialTonightAvatar" />
                  <span>{plan.mine ? "You are hosting" : `@${plan.hostHandle} is hosting`}</span>
                </p>
                <h3>{plan.title}</h3>
                <p className="socialTonightMeta">
                  Tonight, <span className="socialTonightFigure">{TIME.format(new Date(plan.startTime))}</span> · meet at {plan.meetingVenueName}
                </p>
                <p className="socialTonightFoot">
                  <span><span className="socialTonightFigure">{plan.memberCount}</span> going</span>
                  <Link<string> prefetch={false} href={crewPath(plan.crewId)}>{plan.mine ? "Open" : "Ask to join"}</Link>
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
