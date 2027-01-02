"use client";

import { ukPlaceMapUrl, type UkPlaceMapArrival } from "@/lib/ukPlaceMapArrival";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import OpenCrawlTagFilter from "@/components/social/OpenCrawlTagFilter";
import { matchesOpenCrawlTag, OPEN_CRAWL_TAGS, OPEN_CRAWL_TAG_LABELS, type OpenCrawlTag } from "@/lib/openCrawlTags";
import PendingLink from "@/components/nav/PendingLink";
import GuestPlansHere from "@/components/plan/GuestPlansHere";
import SiteNav from "@/components/nav/SiteNav";
import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { usePublicTonightListings } from "@/components/out/usePublicTonightListings";
import { Chip } from "@/components/ui/chip";
import { TabButton } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { joinableThisWeek } from "@/lib/openCrawl";
import { limitFixturePubs, mergeTonightListingRows, type TonightOutAnswer } from "@/lib/tonightOutListings";
import { londonServiceDayBounds } from "@/lib/whatsOn";
import type { LoadWhatsOnResult } from "@/lib/whatsOnStore";
import type { ZonePintIndex } from "@/lib/zones";
import { useLiveClock } from "@/lib/useLiveClock";
import { useListingBoundaryClock } from "@/lib/useListingBoundaryClock";
import { liveVibesNight, nextVibesNight, vibesCardDay, vibesDay, vibesListingDay } from "@/lib/vibes";
import { outDateLabel, outDates, parseOutDate } from "@/lib/out/days";
import type { OutDate } from "@/lib/out/types";
import { londonNightServiceDate } from "@/lib/nightServiceDay";
import { isVibesListingForTonight } from "@/lib/vibesListingPresentation";
import type { WhatsOnRow } from "@/lib/whatsOn";
import { listingHasStarted } from "@/lib/listingTiming";
import { useTonightDestinationIntent, type TonightDestination } from "./useTonightDestinationIntent";
import { CITIES, parseCityId, type CityId } from "@/lib/cities";
import { cityForPoint } from "@/lib/cityBounds.mjs";
import { getNightArea } from "@/lib/nightAreas";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";
import { destinationPlanHref } from "@/lib/destinationPlan";
import type { Route } from "next";
import { rankTonightPicks, tonightPickGroup, tonightDistanceLine, TONIGHT_NEAR_KM, type TonightPick as Pick, type LocatedTonightPick } from "@/lib/tonightDestination";
import { useVibesSocial } from "./useVibesSocial";
import { useTonightPlaces } from "./useTonightPlaces";
import OfferFinder from "./LazyOfferFinder";
import PubDayFacts, { usePubTonightEvents } from "./PubDayFacts";
import { useVibesNights } from "./useVibesNights";
import { VibesPhotos, type PubPhotos } from "./VibesCover";
import type { VibesWalk } from "@/lib/vibesWalks";
import VibesWalks from "./VibesWalks";
import VibesDays from "./VibesDays";
import { useVibesDay } from "./useVibesDay";
import VibesNightRow, { hasInvitation } from "./VibesNightRow";
import VibesNightsWait, { useNightsWait } from "./VibesNightsWait";
import { VibesCrawlRow, VibesListingRow } from "./VibesPickRow";
import "./vibes.css";

const TonightDestinationPicker = dynamic(() => import("./TonightDestinationPicker"), { loading: () => <p role="status">Loading areas…</p> });

export type InitialVibesListings = { hostEnabled?: boolean; whatsOn: LoadWhatsOnResult | null; out: TonightOutAnswer; renderedAt: number };
const LABELS = { deal: "Offers", crawls: "Pub crawls", quiz: "Pub quiz", music: "Live music", sport: "Sport", christmas: "Christmas", event: "Events" };
type Category = keyof typeof LABELS;
const PICTURES: Record<Category, string> = {
  deal: "🏷️", crawls: "🚶", quiz: "📝", music: "🎶", sport: "⚽", christmas: "🎄", event: "📅",
};
const PICKS_SHOWN = 12;
// Reserve only the visible part of a cold finder, including when it resolves empty or fails.
function holdOfferSpace(slot: HTMLDivElement | null) {
  if (slot?.querySelector(".pubOffersPending")) {
    slot.style.setProperty("--offer-top", slot.getBoundingClientRect().top + "px");
  }
}

const warmOffers = () => { void OfferFinder.preload().catch(() => {}); };

function category(row: Pick, selected: Category): boolean {
  if (selected === "christmas") return /christmas|festive|jumper/i.test(row.listing?.title ?? row.crawl?.title ?? "");
  return selected === "crawls" ? Boolean(row.crawl) : row.listing?.kind === selected;
}

function filterPicks(ranked: LocatedTonightPick[], selected: Category | null, tag: OpenCrawlTag | null, joinable: boolean) {
  // Community reports can be available even when all operator schedules expire.
  const categories = (Object.keys(LABELS) as Category[]).filter((kind) =>
    kind === "deal" || ranked.some((pick) => category(pick, kind)));
  const active = selected && categories.includes(selected) ? selected : null;
  const filtered = ranked.filter((row) => (!active || category(row, active)) && (!joinable || Boolean(row.crawl)) && (!tag || Boolean(row.crawl && matchesOpenCrawlTag(row.crawl, tag))));
  return { active, categories, filtered, showFilters: categories.length > 0 };
}

function publicListingState({ whatsOn, out }: ReturnType<typeof usePublicTonightListings>, held?: InitialVibesListings) {
  const rows = (whatsOn.status === "idle" || whatsOn.status === "error") && held?.whatsOn ? held.whatsOn.rows : whatsOn.rows;
  const outAnswer = (out.pending || out.failed) && held ? held.out : out;
  const listingError = whatsOn.status === "error" || outAnswer.failed || held?.whatsOn === null;
  const loading = !held && (whatsOn.status === "idle" || out.pending);
  return { rows, events: outAnswer.body?.events ?? [], withdrawn: outAnswer.body?.withdrawn, listingError, loading };
}

function sameNightSeed(seed: InitialVibesListings | undefined, now: number): InitialVibesListings | undefined {
  return seed && londonServiceDayBounds(seed.renderedAt).start === londonServiceDayBounds(now).start ? seed : undefined;
}

function mateIsOutTonight(pick: Pick, now: number): boolean {
  return Boolean(pick.crawl && pick.mate && vibesDay(pick.at, now).label === "Tonight");
}

function destinationName(destination: TonightDestination): string {
  return typeof destination === "string" ? CITIES[destination].displayName : destination.name;
}

function placeSearch(destination: TonightDestination | null) {
  return destination && typeof destination !== "string" && destination.kind === "place"
    ? ukPlaceMapUrl(destination).slice("/map".length) : "";
}

function signInHref(destination: TonightDestination | null): Route {
  return `/login?mode=signin&from=${encodeURIComponent("/tonight" + placeSearch(destination))}`;
}

function planHref(destination: TonightDestination | null) {
  if (destination && typeof destination !== "string" && destination.kind === "place") {
    return ukPlaceMapUrl(destination);
  }
  return typeof destination === "string" ? `/plan?city=${encodeURIComponent(destination)}` as Route : destinationPlanHref(destination);
}

/** The walks are all in central London, so another destination keeps its own start. */
function walksFor(destination: TonightDestination | null, walks: VibesWalk[]): VibesWalk[] {
  return destination === null || destination === "london" ? walks : [];
}

function groupPicks(picks: LocatedTonightPick[], destination: TonightDestination | null, now: number, night: OutDate) {
  const groups = new Map<string, LocatedTonightPick[]>();
  for (const pick of picks) {
    // Every listing here is on that night, even one that began on an earlier day.
    const day = vibesDay(pick.listing ? `${night}T12:00:00Z` : pick.at, now);
    const dayLabel = `${day.label}${day.weekday ? ` / ${day.weekday}` : ""}`;
    const label = pick.crawl && nightOf(pick.at) !== night ? "Later this week" : destination ? `${tonightPickGroup(pick, true)} - ${dayLabel}` : dayLabel;
    const key = pick.listing && day.label === "Tonight" && listingHasStarted(pick.listing, now) ? `${label} - On now` : label;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(pick);
  }
  return groups;
}

/** The city whose listings a place reads, or null when it is in none we cover. */
function listingCity(destination: TonightDestination | null): CityId | null {
  if (!destination) return "london";
  if (typeof destination === "string") return destination;
  if (destination.kind === "area" && isNightAreaSlug(destination.slug)) return getNightArea(destination.slug).cityId;
  return parseCityId(cityForPoint(destination.center[1], destination.center[0]));
}

/** A few pubs for each match: the nearest to a chosen spot, or a spread across a city. */
function withFewFixturePubs(ranked: LocatedTonightPick[], nearestFirst: boolean): LocatedTonightPick[] {
  const kept = new Set(limitFixturePubs(ranked.flatMap((pick) => pick.listing ?? []), nearestFirst));
  return ranked.filter((pick) => !pick.listing || kept.has(pick.listing));
}

function destinationRanks(picks: Pick[], destination: TonightDestination | null, places: Parameters<typeof rankTonightPicks>[2], now: number) {
  const cityDestination = typeof destination === "string" ? destination : null;
  const intent = destination && typeof destination === "object" ? destination : null;
  const center = cityDestination ? null : intent?.center ?? null;
  const city = cityDestination ?? (intent?.kind === "area"
    ? isNightAreaSlug(intent.slug) ? getNightArea(intent.slug).cityId : null
    : intent?.kind === "near-me" ? parseCityId(cityForPoint(intent.center[1], intent.center[0])) : null);
  const ranked = rankTonightPicks(picks, center, places, city, now);
  if (intent?.kind === "place") {
    const local = ranked.filter(({ distanceKm }) => distanceKm !== null && distanceKm <= TONIGHT_NEAR_KM);
    return { city, ranked: local };
  }
  return { city, ranked };
}

function NightActions({ destination, hostEnabled, nightsHref, hasPlan, menuId = "vibes-more", menu }: {
  destination: TonightDestination | null; hostEnabled?: boolean; nightsHref?: Route; menuId?: string; hasPlan?: boolean;
  menu: [boolean, (open: boolean) => void];
}) {
  const [open, setOpen] = menu;
  const more = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open && document.activeElement === document.body) more.current?.focus({ preventScroll: true });
  }, [open]);
  return <div className="vibesActions" onKeyDown={(event) => {
    if (open && event.key === "Escape") {
      setOpen(false);
      more.current?.focus();
    }
  }}>
    <div className="vibesButtons">
      <Button asChild shape="pill" className="vibesPlanCard" variant={hasPlan ? "secondary" : "primary"} data-primary-action={hasPlan ? undefined : ""}>
        <PendingLink href={planHref(destination)}>Plan a night</PendingLink>
      </Button>
      <Button ref={more} variant="ghost" aria-controls={menuId} aria-expanded={open} onClick={() => setOpen(!open)}>
        More <ChevronDown size={ICON_SIZE.inline} aria-hidden="true" />
      </Button>
    </div>
    <div id={menuId} className="vibesMore" hidden={!open}>
      {nightsHref ? <Link<string> href={nightsHref} prefetch={false}>Your nights</Link> : null}
      {hostEnabled ? <Link href="/tonight?gather=all" prefetch={false}>Host or join an event</Link> : null}
      <Link href="/tonight?import=1" prefetch={false}>Add an event link</Link>
      {open ? <TonightDestinationPicker destination={destination} /> : null}
    </div>
  </div>;
}

function viewerNights(read: ReturnType<typeof useVibesNights>, signedOut: boolean, userId: string | null): ReturnType<typeof useVibesNights> {
  return !signedOut && !userId ? { ...read, status: "loading" } : read;
}

function MatesTonightRail({ picks, status, retry }: {
  picks: Pick[];
  status: "signed-out" | "checking" | "failed" | "ready";
  retry: () => void;
}) {
  return <aside className="vibesRail" aria-label="Friends out tonight">
    <section className="vibesMatesTonight" aria-labelledby="vibes-mates-title">
      <h2 id="vibes-mates-title">Friends out tonight</h2>
      {status === "ready" && picks.length ? (
        <ul>{picks.map((pick) => <VibesCrawlRow key={pick.key} crawl={pick.crawl!} mate />)}</ul>
      ) : <p className="vibesEmpty" role="status">
        {status === "signed-out" && "Sign in to see your friends’ nights."}
        {status === "checking" && "Loading…"}
        {status === "failed" && <>Couldn’t load your friends’ nights. <Button variant="ghost" onClick={retry}>Try again</Button></>}
        {status === "ready" && "None of your friends have an open night tonight."}
      </p>}
    </section>
  </aside>;
}

/** The London service date a start belongs to, or "" for an unreadable one. */
function nightOf(at: string): string {
  const start = Date.parse(at);
  return Number.isFinite(start) ? londonNightServiceDate(start).toISOString().slice(0, 10) : "";
}

function latestShows(rows: WhatsOnRow[]) {
  const shows = new Map<string, WhatsOnRow>();
  for (const row of rows) {
    const start = row.startsAt ? Date.parse(row.startsAt) : row.startsDate;
    if (start === undefined) {
      shows.set(row.id, row);
      continue;
    }
    const place = row.venueId ?? row.placeName.trim().toLowerCase();
    const key = JSON.stringify([row.kind, row.title.trim().toLowerCase(), place, start]);
    const previous = shows.get(key);
    if (!previous || Date.parse(row.observedAt) > Date.parse(previous.observedAt)) shows.set(key, row);
  }
  return Array.from(shows.values());
}

function NightsHead({ nightsHref, actions, tabs, full, past }: {
  actions: React.ReactNode; nightsHref: Route; tabs: boolean; full: boolean; past: boolean;
}) {
  const router = useRouter();
  return (
    <header className="vibesSectionHead">
      <h2 id="vibes-nights-title"><Link<string> href={nightsHref} prefetch={false}>Your nights <ChevronRight size={ICON_SIZE.inline} aria-hidden="true" /></Link></h2>
      {actions}
      {tabs ? (
        <div className={`vibesPeriod${full ? " vibesPeriodFull" : ""}`} role="tablist" aria-label="Your nights">
          <TabButton variant="switch" selected={!past} onClick={() => router.push<string>(nightsHref)}>Upcoming</TabButton>
          <TabButton variant="switch" selected={past} onClick={() => router.push<string>(`${nightsHref}&period=past` as Route)}>Past</TabButton>
        </div>
      ) : null}
    </header>
  );
}

function useNightsSection(nights: ReturnType<typeof useVibesNights>, signedIn: boolean, full: boolean, past: boolean, destination: TonightDestination | null, now: number) {
  const next = nextVibesNight(nights.nights, now);
  const shown = full || past ? nights.nights : next ? [next] : [];
  const list = useRef<HTMLUListElement>(null);
  const wait = useNightsWait(`${full ? "all" : "top"}:${past ? "past" : "upcoming"}`, nights.crewError ? "error" : nights.status, shown.length, list);
  const loading = nights.status === "loading";
  const visible = full || past || shown.length > 0 || (loading && (wait.count === null ? signedIn : wait.count > 0));
  const placeQuery = placeSearch(destination);
  const vibesHref = `/tonight${placeQuery}` as Route;
  const nightsHref = `${vibesHref}${placeQuery ? "&" : "?"}nights=all` as Route;
  return { shown, list, wait, visible, vibesHref, nightsHref, opening: loading && wait.count === null && !visible };
}

function YourNights({ section, nights, full, past, now, mates, actions, signIn }: {
  section: ReturnType<typeof useNightsSection>;
  actions: React.ReactNode;
  signIn: React.ReactNode;
  nights: ReturnType<typeof useVibesNights>;
  full: boolean;
  past: boolean;
  now: number;
  mates: Set<string>;
}) {
  const { shown, list, wait, opening, vibesHref, nightsHref } = section;
  const failed = nights.status === "error" || nights.crewError;
  const featured = shown[0];
  const invites = !full && !past && !failed && featured && !liveVibesNight(featured, now)
    ? nights.nights.filter(night => night !== featured && night.status === "invited" && hasInvitation(night)).length
    : 0;
  const emptyLine = past ? "No past nights yet." : "No nights planned yet.";
  return (
    <section aria-labelledby="vibes-nights-title" className="vibesNights" data-opening={opening ? "" : undefined}>
      <NightsHead actions={actions} nightsHref={nightsHref} tabs={nights.status !== "signed-out" || full} full={full} past={past} />
      {signIn}
      <NightsError nights={nights} />
      {nights.status === "loading" ? <div className="vibesNightsHold"><VibesNightsWait count={wait.count || (past ? 0 : 1)} height={wait.height} emptyLine={emptyLine} past={past} /></div>
        : !failed && !shown.length && nights.status === "ready" ? <p className="vibesEmpty">{emptyLine}</p> : null}
      {shown.length ? (
        <ul ref={list} className="vibesNightsList">
          {shown.map((night, index) => (
            <VibesNightRow key={night.id} night={night} now={now} mates={mates} onChange={nights.retry}
              completed={nights.completed} lastSuccess={nights.lastSuccess(night)} featured={!past && index === 0} past={past} />
          ))}
        </ul>
      ) : null}
      {!full && !past && nights.nights.length > shown.length ? (
        <Link<string> className="vibesBack" href={nightsHref} prefetch={false}>
          See all nights ({nights.nights.length}){invites > 0 ? ` · ${invites} ${invites === 1 ? "invite" : "invites"}` : ""}
        </Link>
      ) : null}
      {full ? <Link<string> className="vibesBack" href={vibesHref} prefetch={false}>Back to Vibes</Link> : null}
    </section>
  );
}

function NightsError({ nights }: { nights: ReturnType<typeof useVibesNights> }) {
  if (nights.status !== "error" && !nights.crewError) return null;
  return <p className="vibesNote" role="status">
    {nights.status === "error" ? "Couldn’t load your nights." : "Couldn’t load your groups."}{" "}
    <Button variant="ghost" disabled={nights.refreshing} onClick={nights.retry}>
      {nights.refreshing ? "Trying again…" : "Try again"}
    </Button>
  </p>;
}

/** "in Bristol for Sat 9", "near Clapham tonight": the place and night a line speaks for. */
function placeAndNight(destination: TonightDestination | null, day: OutDate | null, now: number): string {
  const night = outDateLabel(day ?? outDates(now)[0]!, now);
  const place = destination && typeof destination !== "string" ? `near ${destination.name}` : `in ${destinationName(destination ?? "london")}`;
  return `${place} ${night.startsWith("To") ? night.toLowerCase() : `for ${night}`}`;
}

function EmptyNights({ loading, active, joinable, tag, destination, where }: {
  where: string; loading: boolean; active: Category | null; joinable: boolean; tag: OpenCrawlTag | null; destination: TonightDestination | null;
}) {
  if (loading) return "Loading what’s on…";
  const href = planHref(destination);
  if (joinable && !active && !tag) return <>No open pub crawls {where.replace(/tonight$/, "this week")}. <Link<string> href={href} prefetch={false}>Host your own</Link></>;
  if (active || joinable || tag) return <>No nights match. Try another filter or <Link<string> href={href} prefetch={false}>host your own</Link>.</>;
  return <>Nothing listed {where}. <Link<string> href={href} prefetch={false}>Host a night</Link></>;
}

function FindGroupLink({ joinable, hosted }: { joinable: boolean; hosted?: boolean }) {
  if (!joinable || !hosted) return null;
  return <Button variant="secondary" asChild>
    <Link href="/tonight?gather=all" prefetch={false}>Find a group</Link>
  </Button>;
}

function PickedForYou({ actions, hosted, retainedFields, picks, showFilters, groups, active, categories, onSelect, zoneIndex, loading, listingError, socialFailed, retry, destination, destinationCity, joinable, onJoinable, more, now, tag, onTag, day, onDay }: {
  day: OutDate | null;
  onDay: (day: OutDate | null) => void;
  actions: React.ReactNode;
  retainedFields: React.ReactNode;
  hosted?: boolean;
  picks: Pick[];
  showFilters: boolean;
  groups: Map<string, LocatedTonightPick[]>;
  destination: TonightDestination | null;
  destinationCity: string | null;
  joinable: boolean;
  onJoinable: () => void;
  more?: boolean;
  now: number;
  tag: OpenCrawlTag | null;
  onTag: (tag: OpenCrawlTag | null) => void;
  active: Category | null;
  categories: Category[];
  onSelect: (value: Category | null) => void;
  zoneIndex: ZonePintIndex | null;
  loading: boolean;
  listingError: boolean;
  socialFailed: boolean;
  retry: () => void;
}) {
  const [visibleState, setVisibleState] = useState({ active, count: PICKS_SHOWN });
  const visibleCount = visibleState.active === active ? visibleState.count : PICKS_SHOWN;
  const pubNights = usePubTonightEvents(now, destination, active === null && !tag && !joinable, day);
  const failed = listingError || socialFailed || pubNights.failed;
  const results = useRef<HTMLElement>(null);
  useEffect(() => { if (!loading) results.current?.style.removeProperty("min-height"); }, [loading, day]);
  let remaining = visibleCount;
  const visibleGroups = [...groups].map(([key, rows]) => {
    const visible = rows.slice(0, remaining);
    remaining -= visible.length;
    return [key, visible] as const;
  }).filter(([, rows]) => rows.length > 0);
  const totalPicks = [...groups.values()].reduce((count, rows) => count + rows.length, 0);
  const where = placeAndNight(destination, day, now);
  const city = destination ? destinationName(destination) : active === "deal" ? null : destinationCity;
  return (<section ref={results} className="vibesPicks" aria-labelledby="vibes-picks-title">
          <header className="vibesSectionHead">
            <div>
              <h2 id="vibes-picks-title">{destination || picks.some((pick) => pick.mate) ? "Picked for you" : "What’s on"}</h2>
              {city ? <p className="vibesCity">{city}</p> : null}
            </div>
            {actions}
          </header>
          {active === "deal" ? null : <VibesDays day={day} now={now} onDay={(next) => {
            if (next === day) return;
            // The page below holds still while the night loads.
            if (results.current) results.current.style.minHeight = `${results.current.offsetHeight}px`;
            onDay(next);
          }} />}
          {showFilters ? <form className="vibesCategories" aria-label="Filter nights" action="/tonight#vibes-picks-title" method="get"
            onSubmit={(event) => {
              event.preventDefault();
              const button = (event.nativeEvent as SubmitEvent).submitter;
              onSelect(button?.getAttribute("value") === "offers" ? "deal" : null);
            }}>
            {retainedFields}
            <Chip type="submit" variant="category" aria-pressed={active === null}>All</Chip>
            <Chip variant="category" popoverTarget="vibes-filter" aria-label={tag ? `Vibe: ${OPEN_CRAWL_TAG_LABELS[tag]}` : "Vibe"}><span aria-hidden="true">🎭</span>{tag ? "Vibe (1)" : "Vibe"} <ChevronDown size={14} aria-hidden="true" /></Chip>
            <Chip variant="category" aria-pressed={joinable} onClick={onJoinable}><span aria-hidden="true">👥</span>Open to join</Chip>
            {categories.map((kind) => kind === "deal"
              ? <Chip variant="category" key={kind} type="submit" name="view" value="offers" onPointerDown={warmOffers} aria-pressed={active === kind}><span aria-hidden="true">{PICTURES[kind]}</span>{LABELS[kind]}</Chip>
              : <Chip variant="category" key={kind} aria-pressed={active === kind} onClick={() => onSelect(kind)}><span aria-hidden="true">{PICTURES[kind]}</span>{LABELS[kind]}</Chip>)}
          </form> : null}
          <div id="vibes-filter" className="vibesFilterPopover" popover="auto" role="dialog" aria-label="Vibe"><div className="vibesFilterHead"><h3>Vibe</h3><Button variant="ghost" popoverTarget="vibes-filter" popoverTargetAction="hide">Close</Button></div><OpenCrawlTagFilter value={tag} onChange={(value) => { onTag(value); document.getElementById("vibes-filter")?.hidePopover(); }} /></div>
          {active === "deal" ? <>
            <div key={JSON.stringify(destination)} className="pubOfferSlot" ref={holdOfferSpace}>
              <OfferFinder now={now} destination={destination} />
            </div>
            {visibleGroups.length ? <h3>Other deals tonight</h3> : null}
          </> : null}
          <FindGroupLink joinable={joinable} hosted={hosted} />
          <PubDayFacts facts={pubNights.events} date={pubNights.day} now={now} picks />
          {visibleGroups.map(([key, rows]) => <section className="vibesDayGroup" key={key} aria-label={key}><h3 className="vibesDayTitle">{key}</h3><ul className="vibesPickGrid">{rows.map((pick) => pick.listing
            ? <VibesListingRow key={pick.key} row={pick.listing} zoneIndex={zoneIndex} distance={tonightDistanceLine(pick.distanceKm)} day={vibesListingDay(pick.at, day ?? outDates(now)[0]!, now)} />
            : pick.crawl ? <VibesCrawlRow key={pick.key} crawl={pick.crawl} mate={pick.mate} distance={tonightDistanceLine(pick.distanceKm)} day={vibesCardDay(pick.at, now)} /> : null)}</ul></section>)}
          {active !== "deal" && !picks.length && !pubNights.events.length && !failed ? <p className="vibesEmpty" role="status"><EmptyNights loading={loading || !pubNights.settled} active={active} joinable={joinable} tag={tag} destination={destination} where={where} /></p> : null}
          {totalPicks > visibleCount ? <Button variant="ghost" onClick={() => setVisibleState((state) => ({ active, count: (state.active === active ? state.count : PICKS_SHOWN) + PICKS_SHOWN }))}>Show more</Button>
            : more && active !== "deal" ? <p className="vibesNote">There’s more on than we can show here.</p> : null}
          {failed ? <p className="vibesNote" role="status">{active === "deal" ? "Couldn’t load other deals." : picks.length || pubNights.events.length ? "Some nights couldn’t load." : `Couldn’t load what’s on ${where}.`} <Button variant="ghost" onClick={() => { retry(); pubNights.retry(); }}>Try again</Button></p> : null}
        </section>);
}

function TonightFields({ destination, city, to, full, past, day }: {
  day: OutDate | null; destination: TonightDestination | null; city?: string | null; to?: string | null; full: boolean; past: boolean;
}) {
  return <>
    {destination && typeof destination !== "string" && destination.kind === "place" && <>
      <input type="hidden" name="place" value={destination.name} />
      <input type="hidden" name="lat" value={destination.lat} />
      <input type="hidden" name="lng" value={destination.lng} />
    </>}
    {city && <input type="hidden" name="city" value={city} />}
    {to && <input type="hidden" name="to" value={to} />}
    {day && <input type="hidden" name="day" value={day} />}
    {full && <input type="hidden" name="nights" value="all" />}
    {past && <input type="hidden" name="period" value="past" />}
  </>;
}

function useTonightFilters(now: number) {
  const search = useSearchParams();
  const chosen = parseOutDate(search?.get("day"), now);
  const offers = search?.get("view") === "offers";
  const category = (Object.keys(LABELS) as Category[]).find(key => key !== "deal" && key === search?.get("category"));
  const selected = offers ? "deal" : category ?? null;
  // Offers has its own day. This one waits in the address for the way back.
  const day = chosen === outDates(now)[0] ? null : chosen;
  const tag = offers ? null : OPEN_CRAWL_TAGS.find(key => key === search?.get("vibe")) ?? null;
  const joinable = !offers && search?.get("joinable") === "1";
  function update(next: Category | null, vibe: OpenCrawlTag | null, canJoin: boolean, night = day) {
    if (next === selected && vibe === tag && canJoin === joinable && night === day) return;
    const url = new URL(window.location.href);
    const params = url.searchParams;
    for (const key of ["category", "vibe", "joinable", "day"]) params.delete(key);
    if (night) params.set("day", night);
    if (next === "deal") params.set("view", "offers");
    else {
      if (params.get("view") === "offers") {
        for (const key of ["view", "offerArea", "offerDay", "offerTime", "offerFilter"]) params.delete(key);
        if (url.hash === "#pub-offers-title") url.hash = "";
      }
      if (next) params.set("category", next);
      if (vibe) params.set("vibe", vibe);
      if (canJoin) params.set("joinable", "1");
    }
    if (url.href !== window.location.href) window.history.pushState(null, "", url.pathname + url.search + url.hash);
  }
  return {
    selected, tag, joinable, day: offers ? null : day, keptDay: day, filteredOffers: offers && Boolean(search?.get("offerFilter")),
    setDay: (night: OutDate | null) => update(selected, tag, joinable, night),
    setSelected: (next: Category | null) => update(next, tag, joinable),
    setTag: (vibe: OpenCrawlTag | null) => update(offers ? null : selected, vibe, joinable),
    toggleJoinable: () => update(offers ? null : selected, tag, !joinable),
  };
}

export default function TonightClient({ opening, pubPhotos = {}, city, to, place, initialListings, zoneIndex = null, walks = [], full = false, past = false }: {
  opening?: React.ReactNode;
  pubPhotos?: PubPhotos;
  place?: UkPlaceMapArrival | null;
  city?: string | null;
  to?: string | null;
  initialListings?: InitialVibesListings; zoneIndex?: ZonePintIndex | null; walks?: VibesWalk[]; full?: boolean; past?: boolean }) {
  const auth = useAuth();
  const destination = useTonightDestinationIntent({ city, to, place });
  const viewer = useViewerSession();
  const userId = viewer.signedIn ? auth.user?.id ?? null : null;
  const liveClock = useLiveClock(60_000);
  const [mountedAt] = useState(() => initialListings?.renderedAt ?? Date.now());
  const baseNow = liveClock?.getTime() ?? mountedAt;
  // A clock tick redraws labels without repeatedly reading an account's nights.
  const nightsRead = useVibesNights(userId, auth.handle, past, mountedAt);
  const nights = viewerNights(nightsRead, viewer.signedOut, userId);
  const { selected, setSelected, filteredOffers, tag, setTag, joinable, toggleJoinable, day, keptDay, setDay } = useTonightFilters(baseNow);
  const { social, socialPending, retrySocial } = useVibesSocial(userId);
  const publicListings = usePublicTonightListings();
  const { whatsOn, out } = publicListings;
  useEffect(() => { trackEvent("tonight_screen_view"); }, []);

  const mates = useMemo(() => new Set(social?.userId === userId ? social?.mates : []), [social, userId]);
  const held = sameNightSeed(initialListings, baseNow);
  const { rows, events, withdrawn, listingError, loading: tonightLoading } = publicListingState(publicListings, held);
  const now = useListingBoundaryClock(rows.concat(events), baseNow);
  const merged = mergeTonightListingRows(rows, events, now, rows.length ? "ready" : whatsOn.status, withdrawn);
  const tonight = latestShows(merged).filter((row) => isVibesListingForTonight(row, now));
  const nightDate = day ?? outDates(now)[0]!;
  const cityId = listingCity(destination);
  const nearSpot = destination !== null && typeof destination !== "string";
  // About a kilometre. The page ranks by the exact spot, which stays on the device.
  const near = nearSpot ? `${destination.center[1].toFixed(2)},${destination.center[0].toFixed(2)}` : null;
  // The first page holds London tonight. Any other city, night or spot reads its own.
  const ownRead = day !== null || cityId !== "london";
  const night = useVibesDay(cityId && (ownRead || nearSpot) ? nightDate : null, now, cityId ?? undefined, near);
  const loading = night.loading || (!ownRead && tonightLoading);
  const listings = latestShows([...(ownRead ? [] : tonight), ...night.rows])
    .filter((row) => !row.startsAt || nightOf(row.startsAt) <= nightDate);
  const allPicks: Pick[] = [
    ...listings.map((listing) => ({ key: `listing:${listing.id}:${listing.startsAt ?? listing.startsDate ?? ""}`, at: listing.startsAt ?? (listing.startsDate ? `${listing.startsDate}T12:00:00Z` : ""), listing, mate: false })),
    ...joinableThisWeek(social && (social.userId === userId || social.userId === null) ? social.crawls : [], now)
      .filter((crawl) => crawl.hostHandle !== auth.handle && !nights.nights.some((night) => night.crewId === crawl.crewId))
      .map((crawl) => ({ key: `crew:${crawl.crewId}`, at: crawl.startTime, crawl, mate: mates.has(crawl.hostHandle.toLowerCase()) })),
  ];
  const picks = day ? allPicks.filter((pick) => !pick.crawl || nightOf(pick.at) === day) : allPicks;
  const venueIds = picks.flatMap((pick) => pick.crawl ? [pick.crawl.meetingVenueId] : pick.listing?.venueId ? [pick.listing.venueId] : []);
  const placesState = useTonightPlaces(venueIds, Boolean(destination), typeof destination === "string" ? destination : null);
  const places = placesState.rows;
  const { city: destinationCityId, ranked: everyRanked } = destinationRanks(picks, destination, places, now);
  const ranked = withFewFixturePubs(everyRanked, nearSpot);
  const { active, categories, filtered, showFilters } = filterPicks(ranked, selected, tag, joinable);
  const groups = groupPicks(filteredOffers ? [] : filtered, destination, now, nightDate);
  const matesStatus = viewer.signedOut ? "signed-out"
    : !userId ? (auth.providerAuthState === "unavailable" ? "failed" : "checking")
    : socialPending ? "checking"
    : social?.failed ? "failed" : "ready";
  const matesTonight = (day ? allPicks : ranked).filter((pick) => mateIsOutTonight(pick, now));

  const section = useNightsSection(nights, viewer.signedIn, full, past, destination, now);
  const menu = useState(false);
  const signIn = nights.status === "signed-out" ? <p className="vibesSignIn">
    <Link<string> href={signInHref(destination)} prefetch={false}>Sign in</Link> to see your nights.
  </p> : null;
  const actions = <NightActions menu={menu} hasPlan={!past && section.shown.length > 0} hostEnabled={initialListings?.hostEnabled} destination={destination}
    nightsHref={viewer.signedIn && !section.visible ? section.nightsHref : undefined} />;
  return <main id="main" className="vibesPage" data-testid="tonight-screen">
    <SiteNav active="tonight" />
    <h1 className="sr-only">Vibes</h1>
    <div className="vibesLayout">
      <VibesPhotos value={pubPhotos}>
        {opening}
        {section.visible || (opening && section.opening) ? (
          <YourNights section={section} nights={nights} full={full} past={past} now={now} mates={mates} signIn={signIn}
            actions={section.opening ? <NightActions menu={menu} hostEnabled={initialListings?.hostEnabled} destination={destination} menuId="vibes-opening-more" /> : actions} />
        ) : <NightsError nights={nights} />}
        <PickedForYou hosted={initialListings?.hostEnabled} actions={section.visible ? null : actions} retainedFields={<TonightFields destination={destination} city={city} to={to} full={full} past={past} day={keptDay} />} day={day} onDay={setDay} destinationCity={destinationCityId ? CITIES[destinationCityId].displayName : destination ? null : "London"} tag={tag} onTag={setTag} now={now} destination={destination} joinable={joinable} onJoinable={toggleJoinable} more={night.more || (!ownRead && publicListings.out.body?.more)} picks={filtered} showFilters={showFilters} groups={groups} active={active} categories={categories} onSelect={setSelected} zoneIndex={zoneIndex} loading={loading || socialPending || placesState.loading} listingError={!filteredOffers && (night.failed || (!ownRead && listingError))} socialFailed={!filteredOffers && social?.userId === userId && Boolean(social.failed)} retry={() => { night.retry(); if (!ownRead) { whatsOn.retry(); out.retry(); } retrySocial(); }} />
        <MatesTonightRail picks={matesTonight} status={matesStatus} retry={userId ? retrySocial : auth.retryIdentity} />
        {!past && !full && !joinable ? <VibesWalks walks={walksFor(destination, walks)} /> : null}
        {!section.visible ? signIn : null}
        <GuestPlansHere className="vibesEmpty vibesGuestPlans" />
      </VibesPhotos>
    </div>
  </main>;
}
