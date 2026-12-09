"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import ReadUnavailable from "@/components/ui/read-unavailable";
import {
  PROFILE_CRAWLS_SECTION,
  SAVED_PLAN_PAGE_SIZE,
  ownUnlistedCrawlsLabel,
  type SavedPlanPage,
} from "@/lib/authorCrawlList";
import { authedFetch } from "@/lib/authedFetch";
import { formatPlanStartLabel } from "@/lib/planPresentation";
import { discardBody } from "@/lib/responseBody";

function useProfileSavedPlans(ownerKey: string | null, retry: number) {
  const [position, setPosition] = useState<{ ownerKey: string; offset: number } | null>(null);
  const [read, setRead] = useState<{ ownerKey: string; offset: number; page: SavedPlanPage | null } | null>(null);
  const offset = position && position.ownerKey === ownerKey ? position.offset : 0;
  const ownedRead = read?.ownerKey === ownerKey ? read : null;
  const page = ownedRead?.offset === offset ? ownedRead.page : undefined;

  useEffect(() => {
    if (ownerKey === null) return;
    const key = ownerKey;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await authedFetch(`/api/plans?offset=${offset}`, {
          signal: controller.signal, cache: "no-store",
        }, { requiresIdentity: true });
        if (!response.ok) {
          discardBody(response);
          throw new Error("Saved plans are unavailable");
        }
        const page: SavedPlanPage | null = await response.json();
        if (!Array.isArray(page?.plans) || !Number.isSafeInteger(page.total)) {
          throw new Error("Invalid saved plans");
        }
        if (!controller.signal.aborted) setRead({ ownerKey: key, offset, page });
      } catch {
        if (!controller.signal.aborted) setRead({ ownerKey: key, offset, page: null });
      }
    }
    void load();
    return () => controller.abort();
  }, [ownerKey, offset, retry]);

  return {
    page, offset, unavailable: page === null, total: ownedRead?.page?.total ?? null,
    goTo: (offset: number) => {
      if (ownerKey !== null) setPosition({ ownerKey, offset });
    },
  };
}

export function ownCrawlsRead({ viewerHandle, routeHandle, followKey, readKey, failed, count }: {
  viewerHandle: string;
  routeHandle: string;
  followKey: string;
  readKey: string | null;
  failed: boolean;
  count: number | null;
}) {
  const current = viewerHandle !== "" && viewerHandle === routeHandle && readKey === followKey;
  return { current, unavailable: current && failed, count: current ? count : null };
}

export function useProfileCrawlCount({ viewer, youRoute, ownStoryCount, publicStoryCount, retry }: {
  viewer: { ready: boolean; signedIn: boolean; ownsProfile: boolean; handle: string; key: string };
  youRoute: boolean;
  ownStoryCount: number | null;
  publicStoryCount: number | null;
  retry: number;
}) {
  const ownerReadable = viewer.ready && viewer.signedIn && (viewer.ownsProfile || (youRoute && !viewer.handle));
  const savedPlans = useProfileSavedPlans(ownerReadable ? viewer.key : null, retry);
  const ownStoryTotal = youRoute ? 0 : ownStoryCount;
  const count = !ownerReadable
    ? publicStoryCount
    : savedPlans.total !== null && ownStoryTotal !== null ? savedPlans.total + ownStoryTotal : null;
  return { savedPlans, count };
}

type CrawlStoryPage = {
  rows: { slug: string; title: string; stops: number | null }[];
  total: number | null;
  hasMore: boolean;
  unavailable: boolean;
  widen: (() => void) | null;
};

function CrawlStoryList({ page, moreLabel }: { page: CrawlStoryPage; moreLabel: string }) {
  return <>
    {page.rows.length > 0 ? (
      <ul className="profileCrawlList">
        {page.rows.map((crawl) => (
          <li key={crawl.slug} className="profileCrawlRow">
            <Link href={`/crawls/${encodeURIComponent(crawl.slug)}`}>{crawl.title}</Link>
            {typeof crawl.stops === "number" ? (
              <span className="profileCrawlStops">
                {crawl.stops} {crawl.stops === 1 ? "stop" : "stops"}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    ) : null}
    {page.hasMore ? (
      page.widen ? (
        <button type="button" className="profileCrawlMore" onClick={page.widen}>{moreLabel}</button>
      ) : page.total !== null ? (
        <p className="profileEmpty">And {page.total - page.rows.length} more.</p>
      ) : null
    ) : null}
  </>;
}

function scrollToCrawlsOnMount(section: HTMLElement | null) {
  if (section && window.location.hash === `#${PROFILE_CRAWLS_SECTION}`) {
    section.scrollIntoView?.({ block: "start" });
  }
}

export function ProfileCrawls({ saved, authored, unlisted, retry }: {
  saved: ReturnType<typeof useProfileSavedPlans>;
  authored: CrawlStoryPage;
  unlisted: CrawlStoryPage | null;
  retry: () => void;
}) {
  const { page, offset } = saved;
  return (
    <section id={PROFILE_CRAWLS_SECTION} ref={scrollToCrawlsOnMount} className="profileDropsSection" aria-labelledby="crawlStoriesHeading">
      <h2 id="crawlStoriesHeading" className="profileSectionHeading">Crawls</h2>
      {saved.unavailable ? <ReadUnavailable subject="your crawls" onRetry={retry} /> : null}
      {page ? (
        <>
          <h3 id="my-crawls-heading" className="profileSectionHeading">My crawls</h3>
          {page.plans.length === 0 && offset === 0 ? <p className="profileEmpty">Plans you make or join show up here.</p> : null}
          {page.plans.length > 0 || offset > 0 ? (
            <>
              <ul className="profileCrawlList" aria-labelledby="my-crawls-heading">
                {page.plans.map((plan) => (
                  <li key={plan.id} className="profileCrawlRow">
                    <Link href={`/plan/${plan.id}`} prefetch={false}>{plan.title}</Link>
                    <time className="profileCrawlStops" dateTime={plan.startTime}>{formatPlanStartLabel(plan.startTime)}</time>
                  </li>
                ))}
              </ul>
              {offset > 0 ? (
                <button type="button" className="profileCrawlMore" onClick={() => saved.goTo(offset - SAVED_PLAN_PAGE_SIZE)}>Newer plans</button>
              ) : null}
              {offset + SAVED_PLAN_PAGE_SIZE < page.total ? (
                <button type="button" className="profileCrawlMore" onClick={() => saved.goTo(offset + SAVED_PLAN_PAGE_SIZE)}>Older plans</button>
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
      {authored.unavailable ? <ReadUnavailable subject="public crawls" onRetry={retry} /> : null}
      {unlisted?.unavailable ? <ReadUnavailable subject="your unlisted crawls" onRetry={retry} /> : null}
      <CrawlStoryList page={authored} moreLabel="Show more crawls" />
      {unlisted && unlisted.rows.length > 0 ? (
        <details className="profileCrawlUnlisted">
          <summary>{ownUnlistedCrawlsLabel(unlisted.total)}</summary>
          <CrawlStoryList page={unlisted} moreLabel="Show more unlisted crawls" />
        </details>
      ) : null}
    </section>
  );
}
