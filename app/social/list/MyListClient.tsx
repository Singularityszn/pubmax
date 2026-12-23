"use client";

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerHandle } from "@/components/auth/useViewerHandle";
import MapDoorLink from "@/components/nav/MapDoorLink";
import SiteNav from "@/components/nav/SiteNav";
import { PubRobin } from "@/components/social/PubStreetArt";
import SocialSectionTabs from "@/components/social/SocialSectionTabs";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { authedActionFetch } from "@/lib/authedFetch";
import { MY_LIST_TABS, myListPath, type MyListTab } from "@/lib/myListTabs";
import { discardBody } from "@/lib/responseBody";
import { fetchSavedForHandle, type SavedPubDTO } from "@/lib/savedPubs";
import { BUILT_IN_LIST_TYPES } from "@/lib/savedListPolicy";
import { savedListPath } from "@/lib/savedListUrl";
import type { SocialCrewListItemDTO } from "@/lib/socialCrew";
import { CREW_ROLE_LABEL, crewPath, crewStartsCaption, parseCrewListPage } from "@/lib/socialCrewsUi";
import {
  SOCIAL_PUB_BAND_LABEL,
  socialPubRankingPayload,
  type SocialPubRankingEntry,
} from "@/lib/socialPubRankings";

import "./myList.css";

const WANT_TO_VISIT = BUILT_IN_LIST_TYPES[0];

type Lists = { been: SocialPubRankingEntry[]; want: SavedPubDTO[]; crawls: SocialCrewListItemDTO[] };
type Read<T> = { status: "loading" } | { status: "ready"; items: T } | { status: "unavailable" };

async function readJson(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await authedActionFetch(url, { cache: "no-store", credentials: "same-origin", signal }, { requiresIdentity: true });
  if (!response.ok) {
    discardBody(response);
    throw new Error(`${url} unavailable`);
  }
  return response.json();
}

async function readTab<K extends MyListTab>(tab: K, handle: string, signal: AbortSignal): Promise<Lists[K] | null> {
  if (tab === "been") return socialPubRankingPayload(await readJson("/api/social/rankings", signal)) as Lists[K] | null;
  if (tab === "want") {
    const saved = await fetchSavedForHandle(handle, signal);
    return (saved && saved.filter((entry) => entry.listType === WANT_TO_VISIT)) as Lists[K] | null;
  }
  return (parseCrewListPage(await readJson("/api/social/crews", signal))?.items ?? null) as Lists[K] | null;
}

/** One read of the tab you are on, again when the account changes or you ask. */
function useTabRead<K extends MyListTab>(tab: K, handle: string | null) {
  const { accountRevision } = useAuth();
  const [attempt, setAttempt] = useState(0);
  const key = `${tab}:${handle}:${accountRevision}:${attempt}`;
  const [result, setResult] = useState<{ key: string; read: Read<Lists[K]> } | null>(null);
  useEffect(() => {
    if (!handle) return;
    const controller = new AbortController();
    readTab(tab, handle, controller.signal)
      .then((items) => items ?? Promise.reject(new Error("malformed")))
      .then(
        (items) => { if (!controller.signal.aborted) setResult({ key, read: { status: "ready", items } }); },
        () => { if (!controller.signal.aborted) setResult({ key, read: { status: "unavailable" } }); },
      );
    return () => controller.abort();
  }, [handle, key, tab]);
  const read: Read<Lists[K]> = result?.key === key ? result.read : { status: "loading" };
  return { read, retry: () => setAttempt((value) => value + 1) };
}

function RobinEmpty({ title, line, action }: { title: string; line: string; action: ReactNode }) {
  return (
    <div className="myListEmpty">
      <PubRobin />
      <p className="myListEmptyTitle">{title}</p>
      <p className="myListEmptyLine">{line}</p>
      <div className="myListEmptyAction">{action}</div>
    </div>
  );
}

function Been({ items }: { items: SocialPubRankingEntry[] }) {
  if (!items.length) {
    return (
      <RobinEmpty
        title="Nothing ranked yet"
        line="Rank a pub after you’ve been, and your list sorts itself."
        action={<Link prefetch={false} href="/social">Rank a pub</Link>}
      />
    );
  }
  return (
    <RowList label="Pubs you ranked">
      {items.map((entry) => (
        <RowListItem
          key={entry.venueId}
          href={`/pubs/${encodeURIComponent(entry.venueId)}` as Route}
          lead={<span className="myListPlace">{entry.place}</span>}
          title={entry.venueName ?? "A pub"}
          meta={SOCIAL_PUB_BAND_LABEL[entry.band]}
          trailing={<span className="myListScore" aria-label={`${entry.score.toFixed(1)} out of 10`}>{entry.score.toFixed(1)}</span>}
        />
      ))}
    </RowList>
  );
}

function WantToTry({ items, handle }: { items: SavedPubDTO[]; handle: string }) {
  if (!items.length) {
    return (
      <RobinEmpty
        title="Nothing to try yet"
        line="Save a pub to Want to Visit and it lands here."
        action={<MapDoorLink>Find a pub on the map</MapDoorLink>}
      />
    );
  }
  return (
    <>
      <RowList label={WANT_TO_VISIT}>
        {items.map((entry) => (
          <RowListItem key={entry.venueId} href={entry.venueMapUrl as Route} title={entry.venueName} meta={entry.note} />
        ))}
      </RowList>
      {handle ? (
        <p className="myListMore">
          <Link<string> prefetch={false} href={savedListPath(handle, WANT_TO_VISIT)}>Open the whole list</Link>
        </p>
      ) : null}
    </>
  );
}

function Crawls({ items }: { items: SocialCrewListItemDTO[] }) {
  if (!items.length) {
    return (
      <RobinEmpty
        title="No crawls yet"
        line="Plan a night with your mates and it lands here."
        action={<Link prefetch={false} href="/plan">Plan a night</Link>}
      />
    );
  }
  return (
    <RowList label="Your crawls">
      {items.map((crew) => (
        <RowListItem
          key={crew.crewId}
          href={crewPath(crew.crewId)}
          title={crew.title}
          meta={[crewStartsCaption(crew.startsAt), crew.nightArea].filter(Boolean).join(" · ") || undefined}
          trailing={<span className="myListRole">{CREW_ROLE_LABEL[crew.viewer.role]}</span>}
        />
      ))}
    </RowList>
  );
}

const SUBJECT: Record<MyListTab, string> = { been: "your ranked pubs", want: "your Want to Visit list", crawls: "your crawls" };

function TabBody({ tab, handle }: { tab: MyListTab; handle: string | null }) {
  const { read, retry } = useTabRead(tab, handle);
  if (read.status === "loading") return <p className="myListNote" role="status">Reading your list.</p>;
  if (read.status === "unavailable") return <ReadUnavailable subject={SUBJECT[tab]} onRetry={retry} />;
  if (tab === "been") return <Been items={read.items as Lists["been"]} />;
  if (tab === "want") return <WantToTry items={read.items as Lists["want"]} handle={handle ?? ""} />;
  return <Crawls items={read.items as Lists["crawls"]} />;
}

export default function MyListClient({ tab }: { tab: MyListTab }) {
  const handle = useViewerHandle();
  return (
    <div className="myListShell">
      <SiteNav />
      <main id="main" className="myList" aria-labelledby="my-list-title">
        <SocialSectionTabs active="list" />
        <h1 id="my-list-title" className="myListTitle">My list</h1>
        <nav className="myListTabs" aria-label="My list">
          {MY_LIST_TABS.map((item) => (
            <Link<string>
              key={item.id}
              prefetch={false}
              href={myListPath(item.id)}
              aria-current={item.id === tab ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <TabBody tab={tab} handle={handle} />
      </main>
    </div>
  );
}
