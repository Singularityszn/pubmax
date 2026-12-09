"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronRight, Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import SiteNav from "@/components/nav/SiteNav";
import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { usePublicTonightListings } from "@/components/out/usePublicTonightListings";
import { Chip } from "@/components/ui/chip";
import { TabButton } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { trackEvent } from "@/lib/analytics";
import { parseMatesBoard } from "@/lib/matesBoard";
import { parseOpenCrawlListing, joinableThisWeek, type OpenCrawlListing } from "@/lib/openCrawl";
import { tonightLedeComposition, type TonightOutAnswer } from "@/lib/tonightOutListings";
import { londonServiceDayBounds, type WhatsOnRow } from "@/lib/whatsOn";
import type { LoadWhatsOnResult } from "@/lib/whatsOnStore";
import type { ZonePintIndex } from "@/lib/zones";
import { useLiveClock } from "@/lib/useLiveClock";
import { vibesDay } from "@/lib/vibes";
import { londonDayKey } from "@/lib/londonHour";
import { useVibesNights, vibesRead } from "./useVibesNights";
import VibesNightRow from "./VibesNightRow";
import { VibesCrawlRow, VibesListingRow } from "./VibesPickRow";
import "./vibes.css";

export type InitialVibesListings = { whatsOn: LoadWhatsOnResult | null; out: TonightOutAnswer; renderedAt: number };
type Pick = { key: string; at: string; listing?: WhatsOnRow; crawl?: OpenCrawlListing; mate: boolean };
const LABELS = { crawls: "Pub crawls", quiz: "Pub quiz", music: "Live music", sport: "Sport", christmas: "Christmas", deal: "Offers", event: "Events" };
type Category = keyof typeof LABELS;

function category(row: Pick, selected: Category): boolean {
  if (selected === "christmas") return /christmas|festive|jumper/i.test(row.listing?.title ?? row.crawl?.title ?? "");
  return selected === "crawls" ? Boolean(row.crawl) : row.listing?.kind === selected;
}

function sameNightSeed(seed: InitialVibesListings | undefined, now: number): InitialVibesListings | undefined {
  return seed && londonServiceDayBounds(seed.renderedAt).start === londonServiceDayBounds(now).start ? seed : undefined;
}

function mateIsOutTonight(pick: Pick, now: number): boolean {
  return Boolean(pick.crawl && pick.mate && vibesDay(pick.at, now).label === "Tonight");
}

function pickDay(pick: Pick): string {
  const at = Date.parse(pick.at);
  return Number.isFinite(at) ? londonDayKey(at) : "9999-12-31";
}

function PlanCard() {
  return <Link className="vibesPlanCard" href="/plan" prefetch={false} data-primary-action=""><span className="vibesPlanDisc"><Plus size={24} aria-hidden="true" /></span><span><b>Plan a pub crawl</b><span>Pick an area, tap pubs, invite your mates</span></span></Link>;
}

function viewerNights(read: ReturnType<typeof useVibesNights>, signedOut: boolean, userId: string | null): ReturnType<typeof useVibesNights> {
  return !signedOut && !userId ? { ...read, status: "loading" } : read;
}

function MatesTonightRail({ picks, userId, signedOut }: { picks: Pick[]; userId: string | null; signedOut: boolean }) {
  return <aside className="vibesRail" aria-label="Mates out tonight"><section className="vibesMatesTonight" aria-labelledby="vibes-mates-title"><h2 id="vibes-mates-title">Mates out tonight</h2><p className="vibesNote">Ask to join and the host gets a ping.</p>{picks.length ? <ul>{picks.map((pick) => <VibesCrawlRow key={pick.key} crawl={pick.crawl!} mate />)}</ul> : <p className="vibesEmpty">{signedOut ? "Sign in to see your mates’ nights." : userId ? "No open nights from your mates tonight." : "Checking your mates’ nights…"}</p>}</section></aside>;
}

function YourNights({ nights, full, past, now, mates }: {
  nights: ReturnType<typeof useVibesNights>;
  full: boolean;
  past: boolean;
  now: number;
  mates: Set<string>;
}) {
  const router = useRouter();
  const visibleNights = full ? nights.nights : nights.nights.slice(0, 3);
  return (<section aria-labelledby="vibes-nights-title" className={`vibesNights${full ? " vibesNightsFull" : ""}`}>
          <header className="vibesSectionHead"><h2 id="vibes-nights-title"><Link href="/tonight?nights=all" prefetch={false}>Your nights <ChevronRight size={20} aria-hidden="true" /></Link></h2>
            <div className={`vibesPeriod${full ? " vibesPeriodFull" : ""}`} role="tablist" aria-label="Your nights">
              <TabButton variant="switch" selected={!past} onClick={() => router.push("/tonight?nights=all")}>Upcoming</TabButton>
              <TabButton variant="switch" selected={past} onClick={() => router.push("/tonight?nights=all&period=past")}>Past</TabButton>
            </div>
          </header>
          {nights.status === "signed-out" ? <p className="vibesEmpty">Your next night starts here. <Link href="/login?mode=signin&from=%2Ftonight" prefetch={false}>Sign in</Link> to see your lot.</p>
            : nights.status === "loading" ? <p className="vibesNote" role="status">Getting your nights together…</p>
              : nights.status === "error" ? <p className="vibesNote" role="status">Couldn&apos;t load your nights. <Button variant="ghost" onClick={nights.retry}>Try again</Button></p>
                : !visibleNights.length ? <p className="vibesEmpty">{past ? "No past nights here yet. The next one’s yours to plan." : "Nothing in the diary yet. Pick a pub and get your mates round."}</p> : null}
          {visibleNights.length ? <ul className="vibesNightsList">{visibleNights.map((night) => <VibesNightRow key={night.id} night={night} now={now} mates={mates} onChange={nights.retry} />)}</ul> : null}
          {nights.crewError ? <p className="vibesNote" role="status">Couldn&apos;t check your crews. <Button variant="ghost" onClick={nights.retry}>Try again</Button></p> : null}
          {full ? <Link className="vibesBack" href="/tonight" prefetch={false}>Back to Vibes</Link> : null}
        </section>);
}

function useVibesSocial(userId: string | null) {
  const [social, setSocial] = useState<{ userId: string | null; mates: string[]; crawls: OpenCrawlListing[]; failed: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.allSettled([
      userId ? vibesRead("/api/social/mates-board", controller.signal) : Promise.resolve(null),
      fetch("/api/open-crawls", { signal: controller.signal, cache: "no-store" }).then(async (response) => {
        if (!response.ok) throw new Error("Could not read open crawls");
        return response.json() as Promise<unknown>;
      }),
    ]).then(([board, open]) => {
      if (controller.signal.aborted) return;
      const mates = board.status === "fulfilled" ? parseMatesBoard(board.value) : null;
      const body = open.status === "fulfilled" ? open.value as { status?: string; crawls?: unknown[] } : null;
      const crawls = body && Array.isArray(body.crawls) ? body.crawls.map(parseOpenCrawlListing).filter((row): row is OpenCrawlListing => row !== null) : [];
      setSocial({ userId, mates: mates?.rows.filter((row) => !row.self).map((row) => row.handle.toLowerCase()) ?? [], crawls,
        failed: (Boolean(userId) && !mates) || !body || !["ready", "preview"].includes(body.status ?? "") });
    }).catch(() => undefined);
    return () => controller.abort();
  }, [userId, attempt]);

  return { social, socialPending: social?.userId !== userId, retrySocial: () => setAttempt((value) => value + 1) };
}

function PickedForYou({ picks, groups, active, categories, onSelect, zoneIndex, loading, listingError, socialFailed, retry }: {
  picks: Pick[];
  groups: Map<string, { day: ReturnType<typeof vibesDay>; rows: Pick[] }>;
  active: Category | null;
  categories: Category[];
  onSelect: (value: Category | null) => void;
  zoneIndex: ZonePintIndex | null;
  loading: boolean;
  listingError: boolean;
  socialFailed: boolean;
  retry: () => void;
}) {
  return (<section className="vibesPicks" aria-labelledby="vibes-picks-title">
          <header className="vibesSectionHead"><h2 id="vibes-picks-title">Picked for you</h2><p className="vibesCity">London</p></header>
          {picks.length ? <div className="vibesCategories" aria-label="Filter nights"><Chip variant="category" aria-pressed={active === null} onClick={() => onSelect(null)}>All</Chip>{categories.map((kind) => <Chip variant="category" key={kind} aria-pressed={active === kind} onClick={() => onSelect(kind)}>{LABELS[kind]}</Chip>)}</div> : null}
          {[...groups].map(([key, group]) => <section className="vibesDayGroup" key={key} aria-label={`${group.day.label}${group.day.weekday ? `, ${group.day.weekday}` : ""}`}><h3 className="vibesDayTitle">{group.day.label} {group.day.weekday ? <span>/ {group.day.weekday}</span> : null}</h3><ul className="vibesPickGrid">{group.rows.map((pick) => pick.listing
            ? <VibesListingRow key={pick.key} row={pick.listing} zoneIndex={zoneIndex} />
            : pick.crawl ? <VibesCrawlRow key={pick.key} crawl={pick.crawl} mate={pick.mate} /> : null)}</ul></section>)}
          {!picks.length ? <p className="vibesEmpty" role="status">{listingError || socialFailed ? "Couldn’t check the listings just now." : loading ? "Checking what’s on…" : "No pub nights listed here yet. Make one of your own."}</p> : null}
          {listingError || socialFailed ? <p className="vibesNote" role="status">Some nights couldn&apos;t load. <Button variant="ghost" onClick={retry}>Try again</Button></p> : null}
        </section>);
}

export default function TonightClient({ initialListings, zoneIndex = null, full = false, past = false }: { initialListings?: InitialVibesListings; zoneIndex?: ZonePintIndex | null; full?: boolean; past?: boolean }) {
  const auth = useAuth();
  const viewer = useViewerSession();
  const userId = viewer.signedIn ? auth.user?.id ?? null : null;
  const liveClock = useLiveClock(60_000);
  const [mountedAt] = useState(() => initialListings?.renderedAt ?? Date.now());
  const now = liveClock?.getTime() ?? mountedAt;
  // A clock tick redraws labels without repeatedly reading an account's nights.
  const nightsRead = useVibesNights(userId, auth.handle, past, mountedAt);
  const nights = viewerNights(nightsRead, viewer.signedOut, userId);
  const [selected, setSelected] = useState<Category | null>(null);
  const { social, socialPending, retrySocial } = useVibesSocial(userId);
  const { whatsOn, out } = usePublicTonightListings();
  useEffect(() => { trackEvent("tonight_screen_view"); }, []);

  const mates = useMemo(() => new Set(social?.userId === userId ? social?.mates : []), [social, userId]);
  const held = sameNightSeed(initialListings, now);
  const rows = (whatsOn.status === "idle" || whatsOn.status === "error") && held?.whatsOn ? held.whatsOn.rows : whatsOn.rows;
  const outAnswer = (out.pending || out.failed) && held ? held.out : out;
  const composition = tonightLedeComposition(rows, outAnswer, rows.length ? "ready" : whatsOn.status, now);
  const listings = composition.listingRows.filter((row) => Boolean(row.venueId));
  const picks: Pick[] = [
    ...listings.map((listing) => ({ key: `listing:${listing.id}:${listing.startsAt ?? listing.startsDate ?? ""}`, at: listing.startsAt ?? (listing.startsDate ? `${listing.startsDate}T12:00:00Z` : ""), listing, mate: false })),
    ...joinableThisWeek(social?.userId === userId ? social?.crawls ?? [] : [], now)
      .filter((crawl) => crawl.hostHandle !== auth.handle && !nights.nights.some((night) => night.crewId === crawl.crewId))
      .map((crawl) => ({ key: `crew:${crawl.crewId}`, at: crawl.startTime, crawl, mate: mates.has(crawl.hostHandle.toLowerCase()) })),
  ].sort((a, b) => Number(b.mate) - Number(a.mate) || (Date.parse(a.at) || Number.MAX_SAFE_INTEGER) - (Date.parse(b.at) || Number.MAX_SAFE_INTEGER));
  const categories = (Object.keys(LABELS) as Category[]).filter((kind) => picks.some((pick) => category(pick, kind)));
  const active = selected && categories.includes(selected) ? selected : null;
  const groups = new Map<string, { day: ReturnType<typeof vibesDay>; rows: Pick[] }>();
  for (const pick of picks.filter((row) => !active || category(row, active)).sort((a, b) => pickDay(a).localeCompare(pickDay(b)))) {
    const day = pick.at ? vibesDay(pick.at, now) : { label: "Coming up", weekday: "" };
    const key = `${day.label}:${day.weekday}`;
    if (!groups.has(key)) groups.set(key, { day, rows: [] });
    groups.get(key)!.rows.push(pick);
  }
  const matesTonight = picks.filter((pick) => mateIsOutTonight(pick, now));
  const listingError = whatsOn.status === "error" || outAnswer.failed || held?.whatsOn === null;
  const loading = !held && whatsOn.status === "idle" && out.pending;

  return <main id="main" className="vibesPage" data-testid="tonight-screen">
    <SiteNav active="tonight" />
    <h1 className="sr-only">Vibes</h1>
    <div className="vibesLayout">
      <div className="vibesPhonePlan"><PlanCard /></div>
      <div className="vibesMain">
        <YourNights nights={nights} full={full} past={past} now={now} mates={mates} />
        <PickedForYou picks={picks} groups={groups} active={active} categories={categories} onSelect={setSelected} zoneIndex={zoneIndex} loading={loading || socialPending} listingError={listingError} socialFailed={social?.userId === userId && Boolean(social.failed)} retry={() => { whatsOn.retry(); out.retry(); retrySocial(); }} />
      </div>
      <MatesTonightRail picks={matesTonight} userId={userId} signedOut={viewer.signedOut} />
    </div>
  </main>;
}
