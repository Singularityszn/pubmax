"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";

import {
  OPEN_CRAWL_EMPTY_LINE,
  OPEN_CRAWL_UNREAD_LINE,
  joinableThisWeek,
  openCrawlPlacesLeft,
  openCrawlPlacesLine,
  parseOpenCrawlListing,
  type OpenCrawlListing,
} from "@/lib/openCrawl";
import SampleSkeleton from "@/components/ui/sample-skeleton";
import { crawlMeetingClosure, crawlMeetingLine } from "@/lib/crawlMeetingPlace";
import { crewPath } from "@/lib/socialCrewsUi";
import { authedActionFetch } from "@/lib/authedFetch";
import { loadSurfaceJson } from "@/lib/surfaceDataCache";
import { useSocialFriendsLaunch } from "@/lib/useSocialFriendsLaunch";
import { OpenCrawlSignals } from "@/components/social/OpenCrawlSignals";

// "CRAWLS YOU CAN JOIN THIS WEEK" (launch review 4.5, E1), the first section
// on /crawls. Open crews that carry a plan, starting in the next seven days,
// with a place left. Each row says who hosts it, when, where to meet, the
// host's one line and how many places are left, and its one door is "Ask to
// join": the crew page, where the signed-in join request route already lives
// and the host still says yes or no.
//
// The section is the whole public lane and nothing more, the same lane Tonight
// lists as "Open plans". While Social is in preview it renders nothing.
//
// When Social is enabled, reserve the heading and one-line empty state's
// height before the read answers. This avoids inserting the whole section
// above the route packs later. A non-empty list can still increase its height.

type LoadState =
  | { status: "loading" }
  | { status: "preview" }
  | { status: "degraded" }
  | { status: "ready"; crawls: OpenCrawlListing[] };

const OPEN_CRAWL_URL = "/api/open-crawls";

const WHEN = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function readListings(body: unknown): LoadState {
  if (!body || typeof body !== "object") return { status: "degraded" };
  const record = body as { status?: unknown; crawls?: unknown };
  if (record.status === "preview") return { status: "preview" };
  if (record.status !== "ready" || !Array.isArray(record.crawls)) return { status: "degraded" };
  const crawls: OpenCrawlListing[] = [];
  for (const row of record.crawls) {
    const listing = parseOpenCrawlListing(row);
    if (listing) crawls.push(listing);
  }
  return { status: "ready", crawls: joinableThisWeek(crawls, Date.now()) };
}

export default function CrawlsYouCanJoin() {
  const friendsLaunchEnabled = useSocialFriendsLaunch();
  const { accountRevision, providerAuthState } = useAuth();
  const scope = `${providerAuthState}:${accountRevision}`;
  const [answer, setAnswer] = useState<{ scope: string; state: LoadState } | null>(null);
  const state: LoadState = providerAuthState === "unavailable"
    ? { status: friendsLaunchEnabled ? "degraded" : "preview" }
    : answer?.scope === scope ? answer.state : { status: "loading" };

  useEffect(() => {
    if (providerAuthState === "unresolved" || providerAuthState === "unavailable") return;
    const controller = new AbortController();
    const setState = (state: LoadState) => {
      if (!controller.signal.aborted) setAnswer({ scope, state });
    };
    if (providerAuthState === "authenticated") {
      void authedActionFetch(OPEN_CRAWL_URL, { cache: "no-store", signal: controller.signal }, { requiresIdentity: true })
        .then(async (response) => setState(response.ok ? readListings(await response.json()) : { status: "degraded" }))
        .catch(() => setState({ status: "degraded" }));
      return () => controller.abort();
    }
    void loadSurfaceJson<unknown>(
      OPEN_CRAWL_URL,
      {
        signal: controller.signal,
        validate: (body) => readListings(body).status !== "degraded",
      },
      (body) => setState(readListings(body)),
    )
      .then((source) => {
        if (source === "failed" && !controller.signal.aborted) setState({ status: "degraded" });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "degraded" });
      });
    return () => controller.abort();
  }, [providerAuthState, scope]);

  if (state.status === "preview" || (state.status === "loading" && !friendsLaunchEnabled)) return null;

  return (
    <section className="openCrawls" aria-labelledby="openCrawlsHeading" data-testid="crawls-you-can-join">
      <h2 id="openCrawlsHeading" className="openCrawlsHeading">
        Crawls you can join this week
      </h2>
      {state.status === "loading" ? (
        <SampleSkeleton label="Loading open crawls">
          <p className="openCrawlsLine">{OPEN_CRAWL_EMPTY_LINE}</p>
        </SampleSkeleton>
      ) : state.status === "degraded" ? (
        <p className="openCrawlsLine" role="status">{OPEN_CRAWL_UNREAD_LINE}</p>
      ) : state.crawls.length === 0 ? (
        <p className="openCrawlsLine">{OPEN_CRAWL_EMPTY_LINE}</p>
      ) : (
        <ul className="openCrawlsList">
          {state.crawls.map((crawl) => {
            const left = openCrawlPlacesLeft(crawl);
            return (
              <li key={crawl.crewId} className="openCrawlsRow" data-testid="open-crawl">
                <h3 className="openCrawlsTitle">{crawl.title}</h3>
                <p className="openCrawlsDescription">{crawl.description}</p>
                <p className="openCrawlsMeta">
                  {`@${crawl.hostHandle}, ${WHEN.format(new Date(Date.parse(crawl.startTime)))}`}
                </p>
                <p className="openCrawlsMeta">
                  {`${crawlMeetingLine(crawl.meetingVenueName, crawlMeetingClosure(crawl.meetingVenueId, crawl.startTime))} ${openCrawlPlacesLine(left)}.`}
                </p>
                <OpenCrawlSignals tags={crawl.tags} newFacesWelcome={crawl.newFacesWelcome} className="openCrawlsMeta" />
                <Link<string>
                  prefetch={false}
                  className="openCrawlsJoin"
                  href={crewPath(crawl.crewId)}
                  aria-label={`View crawl: ${crawl.title}`}
                >
                  View crawl
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
