"use client";

import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Bookmark,
  MapPin,
  MessageCircle,
  Search,
  Share2,
  Users,
} from "lucide-react";

import { useViewerHandle } from "@/components/auth/useViewerHandle";
import { useViewerSession } from "@/components/auth/useViewerSession";
import SiteNav from "@/components/nav/SiteNav";
import FindYourLot from "@/components/social/FindYourLot";
import PeopleDirectory from "@/components/social/PeopleDirectory";
import PubRankCompareModal from "@/components/social/PubRankCompareModal";
import SocialSectionTabs from "@/components/social/SocialSectionTabs";
import { PintPriceBadge } from "@/components/PriceBadge";
import { formatCrawlStyleLabel, type CuratedCrawl } from "@/lib/curatedCrawls";
import { myListPath } from "@/lib/myListTabs";
import type { BuiltInListType } from "@/lib/savedListPolicy";
import { toggleSaveDurable } from "@/lib/savedPubs";
import { tonightCheapPintHref, type TonightCheapPint } from "@/lib/tonightCheapPints";

import "./socialBeliHub.css";

const SIGN_IN_HREF = "/login?mode=signin&from=%2Fsocial" as Route;
const WANT_TO_VISIT: BuiltInListType = "Want to Visit";

export default function SocialBeliHub({
  crawls,
  pints,
  viewerSignedIn: serverSignedIn,
  friendsLaunchEnabled,
}: {
  crawls: readonly CuratedCrawl[];
  pints: readonly TonightCheapPint[];
  viewerSignedIn: boolean;
  friendsLaunchEnabled: boolean;
}) {
  const router = useRouter();
  const session = useViewerSession();
  const handle = useViewerHandle() ?? "";
  const viewerSignedIn = session.signedIn || (!session.signedOut && serverSignedIn);
  const [search, setSearch] = useState("");
  const [friendQuery, setFriendQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [savingVenueId, setSavingVenueId] = useState<string | null>(null);
  const [savedVenueIds, setSavedVenueIds] = useState<Set<string>>(() => new Set());
  const [saveErrors, setSaveErrors] = useState<Record<string, string>>({});
  const [inviteCopied, setInviteCopied] = useState(false);
  const [inviteError, setInviteError] = useState(false);

  async function savePubToWant(pub: TonightCheapPint) {
    if (savingVenueId) return;
    setSavingVenueId(pub.venueId);
    setSaveErrors((current) => ({ ...current, [pub.venueId]: "" }));
    try {
      const saved = await toggleSaveDurable(handle, pub.venueId, WANT_TO_VISIT, undefined, "pub", true);
      if (handle.trim() && saved === null) {
        setSaveErrors((current) => ({ ...current, [pub.venueId]: `Could not save ${pub.name} right now. Try again.` }));
        return;
      }
      setSavedVenueIds((current) => new Set(current).add(pub.venueId));
    } catch {
      setSaveErrors((current) => ({ ...current, [pub.venueId]: `Could not save ${pub.name} right now. Try again.` }));
    } finally {
      setSavingVenueId(null);
    }
  }

  useEffect(() => {
    if (friendsLaunchEnabled && !serverSignedIn && session.signedIn) window.location.reload();
  }, [friendsLaunchEnabled, serverSignedIn, session.signedIn]);

  const visiblePints = useMemo(() => {
    if (search.trim().startsWith("@")) return pints;
    const query = search.trim().toLocaleLowerCase("en-GB");
    if (!query) return pints;
    return pints.filter((pub) => `${pub.name} ${pub.borough}`.toLocaleLowerCase("en-GB").includes(query));
  }, [pints, search]);

  async function inviteMates() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/social`);
      setInviteCopied(true);
      setInviteError(false);
      window.setTimeout(() => setInviteCopied(false), 2200);
    } catch {
      setInviteError(true);
    }
  }

  async function sharePub(pub: TonightCheapPint) {
    const url = `${window.location.origin}${tonightCheapPintHref(pub)}`;
    try {
      if (navigator.share) await navigator.share({ title: pub.name, url });
      else await navigator.clipboard.writeText(url);
      setNotice(`${pub.name} share link ready.`);
    } catch (error) {
      if ((error as { name?: unknown } | null)?.name === "AbortError") return;
      setNotice("The share link could not be copied.");
    }
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (search.trim().startsWith("@")) {
      if (!friendsLaunchEnabled) {
        setNotice("Friend search is not open yet. Invite a mate to join you.");
        return;
      }
      setFriendQuery(search.trim().slice(1));
      document.getElementById("social-friends")?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    const query = search.trim();
    if (query) router.push<string>(`/map?q=${encodeURIComponent(query)}`);
  }

  return (
    <div className="socialPage socialBeliShell">
      <SiteNav active="social" />

      <main id="main-content" className="socialBeliMain">
        <header className="socialBeliHeader">
          <h1 className="socialBeliHeading">Your mates, their pints</h1>
          {!viewerSignedIn ? (
            <Link<string> href={SIGN_IN_HREF} prefetch={false} className="socialBeliSignIn">Sign in to post &amp; add friends</Link>
          ) : null}
          <SocialSectionTabs active="feed" />
        </header>

        <form className="socialSearch" role="search" onSubmit={submitSearch}>
          <Search size={19} aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setSearch(value);
              if (value.trim().startsWith("@")) setFriendQuery(value.trim().slice(1));
            }}
            placeholder="Search a pub or a mate"
            aria-label="Search a pub or a mate"
          />
          <button type="submit" aria-label="Search"><ArrowRight size={18} aria-hidden="true" /></button>
        </form>

        <PubRankCompareModal friendsLaunchEnabled={friendsLaunchEnabled} />

        <nav className="socialMobileShortcuts" aria-label="Social shortcuts">
          <a href="#social-friends"><Users size={15} aria-hidden="true" /> Friends</a>
          <button type="button" onClick={inviteMates}><Share2 size={15} aria-hidden="true" /> Invite mates</button>
          <Link href="/social/list" prefetch={false}>Been</Link>
          <Link<string> href={myListPath("want")} prefetch={false}>Want to try</Link>
          <Link href="/social/leaderboard" prefetch={false}>Board</Link>
        </nav>

        <div className="socialBeliGrid">
          <section className="socialBeliFeedCol" aria-label="London pubs and crawl ideas">
            {search.trim() && !search.trim().startsWith("@") ? (
              <p className="socialSearchResult" role="status">
                {visiblePints.length} featured {visiblePints.length === 1 ? "pint" : "pints"} match “{search.trim()}”.
              </p>
            ) : null}

            <section className="socialFeedSection" aria-labelledby="social-london-pints">
              <div className="socialSectionHeading">
                <div>
                  <h2 id="social-london-pints">London pints</h2>
                  <p>Listed prices from London pubs</p>
                </div>
                <Link href="/map" prefetch={false}>Open map <ArrowRight size={15} aria-hidden="true" /></Link>
              </div>

              {visiblePints.length > 0 ? (
                <div className="socialBeliStream">
                  {visiblePints.slice(0, 6).map((pub, index) => (
                    <article className="socialPubCard" key={pub.venueId}>
                      <div className="socialPubCard__topline">
                        <span className="socialPubCard__rank">{String(index + 1).padStart(2, "0")}</span>
                        <span className="socialPubCard__place">{pub.borough || "London"}</span>
                        <PintPriceBadge priceGbp={pub.priceGbp} size="compact" />
                      </div>
                      <h3>
                        <Link<string> href={tonightCheapPintHref(pub)} prefetch={false}>{pub.name}</Link>
                      </h3>
                      <p className="socialPubCard__detail">
                        {pub.drinkLabel ?? "Listed pint"}
                      </p>
                      <div className="socialPostGlassFoot" aria-label={`${pub.name} actions`}>
                        <button type="button" className="socialPostActionBtn" onClick={() => void sharePub(pub)}>
                          <Share2 size={16} aria-hidden="true" /> Share
                        </button>
                        {viewerSignedIn ? (
                          <button
                            type="button"
                            className="socialPostActionBtn"
                            aria-pressed={savedVenueIds.has(pub.venueId)}
                            disabled={savingVenueId === pub.venueId}
                            onClick={() => void savePubToWant(pub)}
                          >
                            <Bookmark size={16} aria-hidden="true" /> {savingVenueId === pub.venueId ? "Saving…" : savedVenueIds.has(pub.venueId) ? "Saved" : "Save"}
                          </button>
                        ) : (
                          <Link<string> href={SIGN_IN_HREF} prefetch={false} className="socialPostActionBtn">
                            <Bookmark size={16} aria-hidden="true" /> Save
                          </Link>
                        )}
                      </div>
                      {saveErrors[pub.venueId] ? <p className="socialActionNotice" role="status">{saveErrors[pub.venueId]}</p> : null}
                    </article>
                  ))}
                </div>
              ) : (
                <p className="socialEmptyNote" role="status">No featured pint cards match. Submit to search all London pubs.</p>
              )}
            </section>

            <section className="socialFeedSection" aria-labelledby="social-crawl-ideas">
              <div className="socialSectionHeading">
                <div>
                  <h2 id="social-crawl-ideas">Crawl ideas</h2>
                  <p>Routes built from London pubs</p>
                </div>
                <Link href="/crawls" prefetch={false}>All crawls <ArrowRight size={15} aria-hidden="true" /></Link>
              </div>
              <div className="socialBeliStream">
                {crawls.slice(0, 4).map((crawl) => {
                  const href = `/crawls/${crawl.id}` as Route;
                  return (
                    <article key={crawl.id} className="socialCrawlCard">
                      <header className="socialCrawlCard__head">
                        <span className="socialCrawlCard__mark" aria-hidden="true"><MapPin size={18} /></span>
                        <div>
                          <span className="socialCrawlCard__byline">Curated crawl</span>
                          <span className="socialCrawlCard__meta">London · {crawl.venueIds.length} pubs</span>
                        </div>
                        <span className="socialCrawlCard__style">{formatCrawlStyleLabel(crawl.crawlStyle)}</span>
                      </header>
                      <Link<string> href={href} prefetch={false} className="socialCrawlCard__body">
                        <h3>{crawl.name}</h3>
                        <p>{crawl.blurb}</p>
                      </Link>
                      <div className="socialPostGlassFoot">
                        <Link<string> href={`/plan?query=${encodeURIComponent(crawl.name)}` as Route} prefetch={false} className="socialPostActionBtn">
                          <MessageCircle size={16} aria-hidden="true" /> Plan with mates
                        </Link>
                        <Link<string> href={href} prefetch={false} className="socialPostActionBtn">
                          <ArrowRight size={16} aria-hidden="true" /> View crawl
                        </Link>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
            {notice ? <p className="socialActionNotice" role="status">{notice}</p> : null}
          </section>

          <aside id="social-friends" className="socialBeliRail" aria-label="Friends and pub lists">
            <section className="socialRailGlassCard">
              <div className="socialRailHead">
                <div>
                  <h2>Find your lot</h2>
                  <p className="socialRailSub">Search by handle and invite your mates.</p>
                </div>
                <button type="button" className="socialRailInviteBtn" onClick={inviteMates}>
                  <Share2 size={15} aria-hidden="true" /> {inviteCopied ? "Copied" : "Invite"}
                </button>
              </div>
              {inviteError ? <p className="socialActionNotice" role="status">Could not copy the invite link.</p> : null}
              {friendsLaunchEnabled ? (
                <>
                  <FindYourLot compact query={friendQuery} onQueryChange={setFriendQuery} />
                  <PeopleDirectory limit={5} />
                </>
              ) : (
                <p className="socialEmptyNote">Friends and their posts will appear here when the feed opens.</p>
              )}
            </section>

            <section className="socialRailGlassCard">
              <h2>Your pub list</h2>
              <p className="socialRailSub">Keep places you have been and pubs you want to try together.</p>
              <div className="socialRailListButtons">
                <Link href="/social/list" prefetch={false} className="socialRailListLink"><span>Been</span><ArrowRight size={16} aria-hidden="true" /></Link>
                <Link<string> href={myListPath("want")} prefetch={false} className="socialRailListLink"><span>Want to try</span><ArrowRight size={16} aria-hidden="true" /></Link>
                <Link href="/social/leaderboard" prefetch={false} className="socialRailListLink"><span>Board</span><ArrowRight size={16} aria-hidden="true" /></Link>
              </div>
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
}
