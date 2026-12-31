"use client";

import { CalendarHeart, ChevronRight, Stamp, Trophy, UserPlus } from "lucide-react";
import type { Route } from "next";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { usePublicProfileCard } from "@/components/auth/usePublicProfileCard";
import { useViewerHandle } from "@/components/auth/useViewerHandle";
import { lazyPanel } from "@/components/map/lazyPanel";
import MapDoorLink from "@/components/nav/MapDoorLink";
import SiteNav from "@/components/nav/SiteNav";
import HandleAvatar from "@/components/profile/HandleAvatar";
import { usePassportRead, type PassportBeenRead } from "@/components/profile/PassportData";
import PubRow from "@/components/pubs/PubRow";
import SocialSectionTabs from "@/components/social/SocialSectionTabs";
import { Button } from "@/components/ui/button";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { profilePath } from "@/lib/appLink";
import { authedActionFetch } from "@/lib/authedFetch";
import { ICON_SIZE } from "@/lib/iconScale";
import { MY_LIST_TABS, myListPath, RANK_TWO_PATH, type MyListTab } from "@/lib/myListTabs";
import { passportDayLabel, type BeenVenue } from "@/lib/profilePassport";
import { discardBody } from "@/lib/responseBody";
import { fetchSavedForHandle, type SavedPubDTO } from "@/lib/savedPubs";
import { BUILT_IN_LIST_TYPES } from "@/lib/savedListPolicy";
import { savedListPath } from "@/lib/savedListUrl";
import type { SocialCrewListItemDTO } from "@/lib/socialCrew";
import { CREW_ROLE_LABEL, crewPath, crewStartsCaption, parseCrewListPage } from "@/lib/socialCrewsUi";
import {
  SOCIAL_PUB_BAND_LABEL,
  socialPubPairs,
  socialPubRankingPayload,
  type SocialPubRankingEntry,
} from "@/lib/socialPubRankings";
import type { ZonePintIndex } from "@/lib/zones";

import MyPlaces, { type PersonalRecords } from "./MyPlaces";
import RankTwoPubs from "./RankTwoPubs";

import "./myList.css";

const ComparePubFlow = lazyPanel(
  () => import("@/components/social/ComparePubFlow"),
  "The ranking did not open.",
  <p className="myListNote" role="status">Opening your ranking…</p>,
);

const WANT_TO_VISIT = BUILT_IN_LIST_TYPES[0];

type Lists = { all: PersonalRecords; been: SocialPubRankingEntry[]; want: SavedPubDTO[]; crawls: SocialCrewListItemDTO[] };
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
  if (tab === "all") {
    const [diary, wanted] = await Promise.all([readJson("/api/diary?tags=0", signal), readJson("/api/wanted?open=1", signal)]) as
      [{ status: string; entries: PersonalRecords["entries"] }, { status: string; wanteds: PersonalRecords["wanteds"] }];
    if (diary.status !== "ready" || wanted.status !== "ready" || !Array.isArray(diary.entries) || !Array.isArray(wanted.wanteds)) return null;
    return { entries: diary.entries, wanteds: wanted.wanteds } as Lists[K];
  }
  if (tab === "been") return socialPubRankingPayload(await readJson("/api/social/rankings", signal)) as Lists[K] | null;
  if (tab === "want") {
    const saved = await fetchSavedForHandle(handle, signal);
    return saved as Lists[K] | null;
  }
  return (parseCrewListPage(await readJson("/api/social/crews", signal))?.items ?? null) as Lists[K] | null;
}

/** One read of the tab you are on, again when the account changes or you ask. */
function useTabRead<K extends MyListTab>(tab: K, handle: string | null) {
  const { accountRevision, user } = useAuth();
  const [attempt, setAttempt] = useState(0);
  const key = `${tab}:${handle}:${user?.id}:${accountRevision}:${attempt}`;
  const [result, setResult] = useState<{ key: string; read: Read<Lists[K]> } | null>(null);
  useEffect(() => {
    if (!handle) return;
    const controller = new AbortController();
    readTab(tab, handle, AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]))
      .then((items) => items ?? Promise.reject(new Error("malformed")))
      .then(
        (items) => { if (!controller.signal.aborted) setResult({ key, read: { status: "ready", items } }); },
        () => { if (!controller.signal.aborted) setResult({ key, read: { status: "unavailable" } }); },
      );
    return () => controller.abort();
  }, [handle, key, tab]);
  const read: Read<Lists[K]> = result?.key === key ? result.read : { status: "loading" };
  return {
    read,
    retry: () => setAttempt((value) => value + 1),
    /** Shows a list a save just answered with. A late answer for another account changes nothing. */
    replace: (items: Lists[K]) =>
      setResult((current) => (current?.key === key ? { key, read: { status: "ready", items } } : current)),
  };
}

function RobinEmpty({ title, line, action }: { title: string; line: string; action: ReactNode }) {
  return (
    <div className="myListEmpty">
      <img className="myListEmptyPal" src="/pal/london/robin.webp" alt="" width={85} height={112} />
      <p className="myListEmptyTitle">{title}</p>
      <p className="myListEmptyLine">{line}</p>
      <div className="myListEmptyAction">{action}</div>
    </div>
  );
}

type VenueToRank = { id: string; name: string };

function Been({ items, unranked, zoneIndex, onRank }: {
  items: SocialPubRankingEntry[];
  unranked: BeenVenue[];
  zoneIndex: ZonePintIndex | null;
  onRank: (venue: VenueToRank | null) => void;
}) {
  if (!items.length && !unranked.length) {
    return (
      <RobinEmpty
        title="Nothing ranked yet"
        line="Rank a pub after you’ve been, and your list sorts itself."
        action={<Button type="button" variant="secondary" onClick={() => onRank(null)}>Rank a pub</Button>}
      />
    );
  }
  return (
    <>
      {items.length ? (
        <RowList label="Pubs you ranked">
          {items.map((entry) => (
            <PubRow
              key={entry.venueId}
              venueId={entry.venueId}
              name={entry.venueName ?? "A pub"}
              place={entry.place}
              line={SOCIAL_PUB_BAND_LABEL[entry.band]}
              zoneIndex={zoneIndex}
            />
          ))}
        </RowList>
      ) : null}
      {unranked.length ? (
        <section aria-labelledby="my-list-unranked">
          <h2 id="my-list-unranked" className="myListHeading">Been, not ranked yet</h2>
          <RowList label="Pubs you have been to and not ranked">
            {unranked.map((venue) => {
              const name = venue.venueName || "A pub";
              return (
                <PubRow
                  key={venue.venueId}
                  venueId={venue.venueId}
                  name={name}
                  line={venue.lastDate ? passportDayLabel(venue.lastDate) : undefined}
                  zoneIndex={zoneIndex}
                  action={
                    <Button type="button" variant="secondary" size="sm" aria-label={`Rank ${name}`} onClick={() => onRank({ id: venue.venueId, name })}>
                      Rank
                    </Button>
                  }
                />
              );
            })}
          </RowList>
        </section>
      ) : null}
    </>
  );
}

function WantToTry({ items, handle, zoneIndex }: { items: SavedPubDTO[]; handle: string; zoneIndex: ZonePintIndex | null }) {
  if (!items.length) {
    return (
      <RobinEmpty
        title="Nothing to try yet"
        line="Save a pub to Want to Visit and it lands here."
        action={<Button asChild variant="secondary"><MapDoorLink>Find a pub on the map</MapDoorLink></Button>}
      />
    );
  }
  return (
    <>
      <RowList label={WANT_TO_VISIT}>
        {items.map((entry) => (
          <PubRow key={entry.venueId} venueId={entry.venueId} name={entry.venueName} href={entry.venueMapUrl} line={entry.note} zoneIndex={zoneIndex} />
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
        action={<Button asChild variant="secondary"><Link prefetch={false} href="/plan">Plan a night</Link></Button>}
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

const SUBJECT: Record<MyListTab, string> = { all: "your places", been: "your ranked pubs", want: "your Want to Visit list", crawls: "your crawls" };

function Identity({ handle }: { handle: string }) {
  const card = usePublicProfileCard(handle);
  const invite = `/add/${encodeURIComponent(handle)}` as Route;
  return (
    <header className="myListIdentity">
      <Link<string> prefetch={false} href={profilePath(handle)} className="myListPerson">
        <HandleAvatar handle={handle} displayName={card?.displayName} avatarUrl={card?.avatarUrl} className="myListFace" size={56} eager />
        <span>
          <strong>{card?.displayName ?? `@${handle}`}</strong>
          {card?.displayName ? <span>@{handle}</span> : null}
        </span>
      </Link>
      <Link<string> prefetch={false} href={invite} className="myListAdd" aria-label="Invite your mates">
        <UserPlus size={ICON_SIZE.control} aria-hidden="true" />
      </Link>
    </header>
  );
}

function Doors({ handle }: { handle: string }) {
  const doors = [
    { title: "Pint Passport", line: "See your stamps", href: `${profilePath(handle)}#passport-been`, icon: Stamp },
    { title: "Leaderboard", line: "You and your mates", href: "/social/leaderboard", icon: Trophy },
    { title: "Year in Pints", line: "Your year so far", href: "/pal#year-in-pints", icon: CalendarHeart },
  ];
  return (
    <nav aria-label="More of yours" className="myListDoors">
      <RowList>
        {doors.map(({ title, line, href, icon: Icon }) => (
          <RowListItem
            key={title}
            href={href as Route}
            lead={<Icon size={ICON_SIZE.control} aria-hidden="true" />}
            title={title}
            meta={line}
            trailing={<ChevronRight size={ICON_SIZE.inline} aria-hidden="true" />}
          />
        ))}
      </RowList>
    </nav>
  );
}

function useMyLists(tab: MyListTab, handle: string | null) {
  const all = useTabRead("all", tab === "all" ? handle : null);
  const been = useTabRead("been", handle);
  const want = useTabRead("want", handle);
  const crawls = useTabRead("crawls", tab === "crawls" ? handle : null);
  const passport = usePassportRead<PassportBeenRead>("been", handle ?? "", Boolean(handle));
  const wishlist = want.read.status === "ready" ? want.read.items.filter((entry) => entry.listType === WANT_TO_VISIT) : [];
  const ranked = been.read.status === "ready" ? been.read.items : null;
  const rankedIds = new Set(ranked?.map((entry) => entry.venueId));
  const unranked = ranked ? (passport.body?.venues ?? []).filter((venue) => !rankedIds.has(venue.venueId)) : [];
  // A count is printed only when every list behind it answered.
  const counts: Partial<Record<MyListTab, number>> = {
    been: ranked && passport.body ? ranked.length + unranked.length : undefined,
    want: want.read.status === "ready" ? wishlist.length : undefined,
  };
  return { all, been, want, wishlist, crawls, passport, ranked, unranked, counts };
}

export default function MyListClient({ tab, ranking = false, zoneIndex = null }: {
  tab: MyListTab;
  ranking?: boolean;
  zoneIndex?: ZonePintIndex | null;
}) {
  const handle = useViewerHandle();
  const { accountRevision, user } = useAuth();
  const { all, been, want, wishlist, crawls, passport, ranked, unranked, counts } = useMyLists(tab, handle);
  const [flow, setFlow] = useState<{ account: typeof accountRevision; venue: VenueToRank | null } | null>(null);

  function body() {
    if (tab === "all") {
      if (!user || !handle) return <p className="myListNote" role="status">Checking your account.</p>;
      const failed = [all, want, been].find(({ read }) => read.status === "unavailable");
      if (failed) return <ReadUnavailable subject={SUBJECT.all} onRetry={failed.retry} />;
      if (passport.status === "unavailable" || passport.status === "refused") return <ReadUnavailable subject="your visits" onRetry={passport.retry} />;
      if (all.read.status !== "ready" || want.read.status !== "ready" || !ranked || !passport.body) {
        return <p className="myListNote" role="status">Reading your places.</p>;
      }
      return <MyPlaces key={`${user.id}:${accountRevision}`} zoneIndex={zoneIndex} records={all.read.items} saved={want.read.items} ranked={ranked}
        visited={passport.body.venues} handle={handle} userId={user.id} />;
    }
    const current = tab === "been" ? been : tab === "want" ? want : crawls;
    if (current.read.status === "loading") return <p className="myListNote" role="status">Reading your list.</p>;
    if (current.read.status === "unavailable") return <ReadUnavailable subject={SUBJECT[tab]} onRetry={current.retry} />;
    if (tab === "want") return <WantToTry items={wishlist} handle={handle ?? ""} zoneIndex={zoneIndex} />;
    if (tab === "crawls") return <Crawls items={current.read.items as Lists["crawls"]} />;
    const entries = current.read.items as Lists["been"];
    if (ranking) return <RankTwoPubs key={accountRevision} entries={entries} onSaved={been.replace} onLost={been.retry} />;
    if (!entries.length && passport.status === "loading") return <p className="myListNote" role="status">Reading your list.</p>;
    return (
      <>
        <Been items={entries} unranked={unranked} zoneIndex={zoneIndex} onRank={(venue) => setFlow({ account: accountRevision, venue })} />
        {passport.status === "unavailable" ? <ReadUnavailable subject="the rest of your Been list" onRetry={passport.retry} /> : null}
      </>
    );
  }

  function primary() {
    if (ranking || tab === "all" || tab === "crawls") return null;
    if (tab === "want") {
      return want.read.status === "ready" && wishlist.length ? (
        <Button asChild size="large" data-primary-action=""><MapDoorLink>Find a pub</MapDoorLink></Button>
      ) : null;
    }
    if (!ranked?.length) return null;
    return socialPubPairs(ranked).length ? (
      <Button asChild size="large" data-primary-action=""><Link<string> prefetch={false} href={RANK_TWO_PATH}>Rank two pubs</Link></Button>
    ) : (
      <Button type="button" size="large" data-primary-action="" onClick={() => setFlow({ account: accountRevision, venue: null })}>Rank a pub</Button>
    );
  }
  const action = primary();

  return (
    <div className="myListShell">
      <SiteNav />
      <main id="main" className="myList" aria-labelledby="my-list-title">
        <SocialSectionTabs active="list" />
        <h1 id="my-list-title" className="myListTitle">My list</h1>
        {handle && !ranking ? <Identity handle={handle} /> : null}
        {ranking ? null : (
          <nav className="myListTabs" aria-label="My list">
            {MY_LIST_TABS.map((item) => (
              <Link<string>
                key={item.id}
                prefetch={false}
                href={myListPath(item.id)}
                aria-current={item.id === tab ? "page" : undefined}
              >
                {item.label}
                {counts[item.id] !== undefined ? <span className="myListCount">{counts[item.id]}</span> : null}
              </Link>
            ))}
          </nav>
        )}
        {body()}
        {handle && !ranking ? <Doors handle={handle} /> : null}
        {action ? <div className="myListPrimary">{action}</div> : null}
      </main>
      {flow && flow.account === accountRevision && ranked ? (
        <ComparePubFlow
          key={accountRevision}
          entries={ranked}
          startVenue={flow.venue}
          onSaved={been.replace}
          onClose={(refresh) => {
            setFlow(null);
            if (refresh) void refresh.then(been.retry, been.retry);
          }}
        />
      ) : null}
    </div>
  );
}
