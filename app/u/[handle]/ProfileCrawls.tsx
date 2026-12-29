"use client";

import Image from "next/image";
import Link from "next/link";
import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";

import RouteThumbnail from "@/components/crawls/RouteThumbnail";
import { Button } from "@/components/ui/button";
import ReadUnavailable from "@/components/ui/read-unavailable";
import {
  PROFILE_CRAWLS_SECTION,
  SAVED_PLAN_PAGE_SIZE,
  ownUnlistedCrawlsLabel,
  readSavedPlanPage,
  type SavedPlanPage,
  type SavedPlanSummary,
} from "@/lib/authorCrawlList";
import { authedFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import { keepSavedCrawlsPlace, readSavedCrawlsPlace } from "@/lib/savedCrawlsPlace";
import { savedNight } from "@/lib/savedNight";
import { venueImageLoader } from "@/lib/venueImages";
import "./profileCrawls.css";

const thumbnailLoader = venueImageLoader(384);
const SECOND_PRESS_MS = 800;

function useProfileSavedPlans(ownerKey: string | null, accountId: string | null, retry: number) {
  const [position, setPosition] = useState<{ ownerKey: string; offset: number } | null>(null);
  const [read, setRead] = useState<{ ownerKey: string; offset: number; page: SavedPlanPage | null } | null>(null);
  const kept = useMemo(() => ownerKey !== null && accountId ? readSavedCrawlsPlace(accountId) : null, [ownerKey, accountId]);
  const turned = position !== null && position.ownerKey === ownerKey;
  const offset = turned ? position.offset : kept?.offset ?? 0;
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
        const page = readSavedPlanPage(await response.json());
        if (!page) throw new Error("Invalid saved plans");
        if (controller.signal.aborted) return;
        const last = Math.max(0, Math.ceil(page.total / SAVED_PLAN_PAGE_SIZE) - 1) * SAVED_PLAN_PAGE_SIZE;
        // Crawls can end while their page is away.
        if (offset > last) setPosition({ ownerKey: key, offset: last });
        else setRead({ ownerKey: key, offset, page });
      } catch {
        if (!controller.signal.aborted) setRead({ ownerKey: key, offset, page: null });
      }
    }
    void load();
    return () => controller.abort();
  }, [ownerKey, offset, retry]);

  return {
    // The rows on screen stay until the next page answers.
    page: page ?? (page === undefined ? ownedRead?.page ?? undefined : null),
    loading: page === undefined, offset, unavailable: page === null, total: ownedRead?.page?.total ?? null,
    openedRow: turned ? null : kept?.row ?? null,
    keepRow: (row: number) => {
      if (accountId) keepSavedCrawlsPlace(accountId, { offset, row });
    },
    goTo: (offset: number) => {
      if (ownerKey === null) return;
      setPosition({ ownerKey, offset });
      if (accountId) keepSavedCrawlsPlace(accountId, { offset, row: null });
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
  viewer: { ready: boolean; signedIn: boolean; ownsProfile: boolean; accountId: string | null; key: string };
  youRoute: boolean;
  ownStoryCount: number | null;
  publicStoryCount: number | null;
  retry: number;
}) {
  const ownerReadable = viewer.ready && viewer.signedIn && viewer.ownsProfile;
  // The heading is the owner's before their session has settled.
  const own = viewer.ownsProfile && (viewer.signedIn || !viewer.ready);
  const savedPlans = { ...useProfileSavedPlans(ownerReadable ? viewer.key : null, viewer.accountId, retry), own };
  const ownStoryTotal = youRoute ? 0 : ownStoryCount;
  const count = !ownerReadable
    ? publicStoryCount
    : savedPlans.total !== null && ownStoryTotal !== null ? savedPlans.total + ownStoryTotal : null;
  return { savedPlans, count };
}

type SavedPlans = ReturnType<typeof useProfileCrawlCount>["savedPlans"];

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
      <ul className="savedNights">
        {page.rows.map((crawl) => (
          <li key={crawl.slug} className="savedNight">
            <Link href={`/crawls/${encodeURIComponent(crawl.slug)}`} className="savedNightLink savedNightLink--plain">
              <span className="savedNightText">
                <span className="savedNightName">{crawl.title}</span>
                {typeof crawl.stops === "number" ? (
                  <span className="savedNightWhen">{crawl.stops} {crawl.stops === 1 ? "stop" : "stops"}</span>
                ) : null}
              </span>
              <ChevronRight className="savedNightGo" size={ICON_SIZE.inline} aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    ) : null}
    {page.hasMore ? (
      page.widen ? (
        <div className="savedNightsPager"><Button type="button" variant="secondary" onClick={page.widen}>{moreLabel}</Button></div>
      ) : page.total !== null ? (
        <p className="savedNightsEmpty">And {page.total - page.rows.length} more.</p>
      ) : null
    ) : null}
  </>;
}

function scrollToCrawlsOnMount(section: HTMLElement | null) {
  if (section && window.location.hash === `#${PROFILE_CRAWLS_SECTION}`) {
    section.scrollIntoView?.({ block: "start" });
  }
}

/** The night's own pub photos. Without one, its route. Without that, its date. */
function SavedNightArt({ night }: { night: ReturnType<typeof savedNight> }) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const cards = night.photos.filter((photo) => !failed.includes(photo)).map((photo) => (
    <span key={photo} className="savedNightCard">
      <Image src={photo} alt="" width={48} height={56} loader={thumbnailLoader} draggable={false}
        onError={() => setFailed((held) => [...held, photo])} />
    </span>
  ));
  if (cards.length === 0 && night.shape) {
    cards.push(<span key="route" className="savedNightCard"><RouteThumbnail points={night.shape} className="savedNightRoute" /></span>);
  }
  if (cards.length === 0 && night.date) {
    cards.push(
      <span key="date" className="savedNightCard savedNightDate">
        <span className="savedNightDay">{night.date.day}</span>
        <span className="savedNightMonth">{night.date.month}</span>
      </span>,
    );
  }
  return <span className="savedNightArt" aria-hidden="true">{cards}</span>;
}

function SavedNightRow({ plan, now, onOpen }: { plan: SavedPlanSummary; now: number; onOpen: () => void }) {
  const night = savedNight(plan, now);
  return (
    <li className="savedNight">
      <Link href={`/plan/${plan.id}`} prefetch={false} className="savedNightLink" onClick={onOpen}>
        <SavedNightArt night={night} />
        <span className="savedNightText">
          <span className="savedNightName">{night.name}</span>
          {night.route ? <span className="savedNightVia">{night.route}</span> : null}
          <time className="savedNightWhen" dateTime={plan.startTime}>{night.when}</time>
        </span>
        <ChevronRight className="savedNightGo" size={ICON_SIZE.inline} aria-hidden="true" />
      </Link>
    </li>
  );
}

type PressedSpot = { x: number; y: number };

/** A quick second press lands on this, not on what the new page puts under the first one. */
function SpentPress({ spot, onPress }: { spot: PressedSpot; onPress: () => void }) {
  return createPortal(
    <span className="savedNightsSpentPress" aria-hidden="true" style={{ left: spot.x, top: spot.y }}
      onMouseDown={(event) => event.preventDefault()} onClick={onPress} />,
    document.body,
  );
}

function SavedNights({ saved, now, onPage }: { saved: SavedPlans; now: number; onPage: () => void }) {
  const { page, offset, loading, openedRow } = saved;
  const turning = useRef(false);
  const rows = useRef<HTMLUListElement>(null);
  const returned = useRef(false);
  const [spent, setSpent] = useState<PressedSpot | null>(null);
  const goTo = (next: number, event: MouseEvent) => {
    turning.current = true;
    // A key press has no spot to press again.
    if (event.detail > 0) setSpent({ x: event.clientX, y: event.clientY });
    saved.goTo(next);
  };
  useEffect(() => {
    if (loading || !turning.current) return;
    turning.current = false;
    onPage();
  }, [loading, onPage]);
  useEffect(() => {
    if (loading || !spent) return;
    const timer = window.setTimeout(() => setSpent(null), SECOND_PRESS_MS);
    return () => window.clearTimeout(timer);
  }, [loading, spent]);
  useEffect(() => {
    if (loading || openedRow === null || returned.current || !rows.current) return;
    returned.current = true;
    rows.current.children[openedRow]?.scrollIntoView({ block: "center" });
  }, [loading, openedRow]);
  return <>
    {page?.plans.length === 0 && offset === 0 ? <p className="savedNightsEmpty">Plans you make or join show up here.</p> : null}
    {page && page.plans.length > 0 ? (
      <ul ref={rows} className="savedNights" aria-labelledby="crawlStoriesHeading" aria-busy={loading}>
        {page.plans.map((plan, row) => <SavedNightRow key={plan.id} plan={plan} now={now} onOpen={() => saved.keepRow(row)} />)}
      </ul>
    ) : null}
    {offset > 0 || (page && offset + SAVED_PLAN_PAGE_SIZE < page.total) ? (
      <div className="savedNightsPager">
        {offset > 0 ? (
          <Button type="button" variant="secondary" disabled={loading} onClick={(event) => goTo(offset - SAVED_PLAN_PAGE_SIZE, event)}>Newer plans</Button>
        ) : null}
        {page && offset + SAVED_PLAN_PAGE_SIZE < page.total ? (
          <Button type="button" variant="secondary" disabled={loading} onClick={(event) => goTo(offset + SAVED_PLAN_PAGE_SIZE, event)}>Older plans</Button>
        ) : null}
      </div>
    ) : null}
    {spent ? <SpentPress spot={spent} onPress={() => setSpent({ ...spent })} /> : null}
  </>;
}

export function ProfileCrawls({ saved, authored, unlisted, retry }: {
  saved: SavedPlans;
  authored: CrawlStoryPage;
  unlisted: CrawlStoryPage | null;
  retry: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [now] = useState(() => Date.now());
  const toHeading = useCallback(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, []);
  const total = saved.total ?? 0;
  const hasStories = authored.rows.length > 0 || (unlisted?.rows.length ?? 0) > 0;
  return (
    <section id={PROFILE_CRAWLS_SECTION} ref={scrollToCrawlsOnMount} className="profileDropsSection" aria-labelledby="crawlStoriesHeading">
      <div className="savedNightsHead">
        <h2 id="crawlStoriesHeading" ref={heading} tabIndex={-1} className="profileSectionHeading">{saved.own ? "My crawls" : "Crawls"}</h2>
        {total > 1 ? <span className="savedNightsCount">{total}<span className="sr-only"> saved plans</span></span> : null}
      </div>
      {saved.unavailable ? <ReadUnavailable subject="your crawls" onRetry={retry} /> : null}
      <SavedNights saved={saved} now={now} onPage={toHeading} />
      {total > 0 && hasStories ? <h3 className="savedNightsSubheading">Published</h3> : null}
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
