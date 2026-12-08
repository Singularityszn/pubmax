"use client";

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowRight,
  Bookmark,
  Camera,
  Heart,
  MapPin,
  MessageCircle,
  Share2,
  Trophy,
  UserPlus,
} from "lucide-react";

import { useViewerSession } from "@/components/auth/useViewerSession";
import SiteNav from "@/components/nav/SiteNav";
import FindYourLot from "@/components/social/FindYourLot";
import PeopleDirectory from "@/components/social/PeopleDirectory";
import SocialSectionTabs from "@/components/social/SocialSectionTabs";
import { PintPriceBadge } from "@/components/PriceBadge";
import { formatCrawlStyleLabel, type CuratedCrawl } from "@/lib/curatedCrawls";
import type { TonightCheapPint } from "@/lib/tonightCheapPints";

import "./socialBeliHub.css";

type FeedFilter = "all" | "crawls" | "rankings";

const SIGN_IN_HREF = "/login?mode=signin&from=%2Fsocial" as Route;

const STORY_BADGES = [
  { id: "soho", label: "Soho", emoji: "🍻" },
  { id: "fleet", label: "Fleet St", emoji: "✍️" },
  { id: "bloomsbury", label: "Bloomsbury", emoji: "📚" },
  { id: "riverside", label: "Riverside", emoji: "🌉" },
  { id: "historic", label: "Historic", emoji: "🏛️" },
] as const;

const POSTER_TONES = ["pink", "emerald", "cream"] as const;
const POSTER_EMOJIS = ["🍻", "✍️", "📚", "🌉", "🏛️"] as const;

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
  const session = useViewerSession();
  const viewerSignedIn = session.signedIn || (!session.signedOut && serverSignedIn);
  const [filter, setFilter] = useState<FeedFilter>("all");
  const [draft, setDraft] = useState("");
  const [showSignInHint, setShowSignInHint] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [inviteError, setInviteError] = useState(false);
  const [noticeCrawlId, setNoticeCrawlId] = useState<string | null>(null);

  useEffect(() => {
    if (friendsLaunchEnabled && !serverSignedIn && session.signedIn) {
      window.location.reload();
    }
  }, [friendsLaunchEnabled, serverSignedIn, session.signedIn]);

  const showCrawls = filter === "all" || filter === "crawls";
  const showRankings = filter === "all" || filter === "rankings";

  const handleInviteMates = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/social`);
      setInviteCopied(true);
      setTimeout(() => setInviteCopied(false), 2200);
    } catch {
      setInviteError(true);
    }
  };

  return (
    <div className="socialPage socialBeliShell">
      <SiteNav active="social" />

      <main id="main-content" className="socialBeliMain">
        <header className="socialBeliHeader">
          <div className="socialBeliTitleRow">
            <h1 className="socialBeliHeading">Your mates, their pints</h1>
            <SocialSectionTabs active="feed" />
          </div>
          {viewerSignedIn ? <span className="socialBeliSignInPill">Signed in</span> : <Link<string> href={SIGN_IN_HREF} prefetch={false} className="socialBeliSignInPill">
            <UserPlus size={15} aria-hidden="true" />
            Sign in to post &amp; add friends
          </Link>}
        </header>

        <nav className="socialMobileShortcuts" aria-label="Social shortcuts">
          <a href="#social-friends">Friends</a>
          <Link href="/social/list" prefetch={false}>Been</Link>
          <Link href="/social/list" prefetch={false}>Want to try</Link>
        </nav>

        <div className="socialBeliGrid">
          {/* Left Feed Column: Crawl Stories + Composer + Filter Pills + Feed / Beli Rankings */}
          <section className="socialBeliFeedCol" aria-label="Pub crawl stories, feed and lowest pints">
            {/* Instagram-style Crawl Stories Strip */}
            <div className="socialStoriesStrip" aria-label="Crawl stories">
              <Link<string> href={viewerSignedIn ? "/plan" : SIGN_IN_HREF} prefetch={false} className="socialStoryItem">
                <span className="socialStoryRing socialStoryRing--add" aria-hidden="true">
                  +
                </span>
                <span className="socialStoryLabel">Your crawl</span>
              </Link>
              {STORY_BADGES.map((story, idx) => {
                const crawl = crawls[idx];
                const href = (crawl ? `/crawls/${crawl.id}` : "/crawls") as Route;
                return (
                  <Link<string> key={story.id} href={href} prefetch={false} className="socialStoryItem">
                    <span className="socialStoryRing" aria-hidden="true">
                      <span className="socialStoryInner">{story.emoji}</span>
                    </span>
                    <span className="socialStoryLabel">{story.label}</span>
                  </Link>
                );
              })}
            </div>

            {/* X / Instagram-style Post & Rank Composer (gates cleanly to sign-in on submit) */}
            <form
              className="socialComposerCard"
              onSubmit={(e) => {
                e.preventDefault();
                setShowSignInHint(true);
              }}
            >
              <div className="socialComposerTop">
                <span className="socialComposerAvatar" aria-hidden="true">
                  🍻
                </span>
                <textarea
                  rows={2}
                  readOnly={!viewerSignedIn}
                  onFocus={() => { if (!viewerSignedIn) setShowSignInHint(true); }}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  className="socialComposerInput"
                  placeholder={viewerSignedIn ? "Talk about your crawl, upload a pint photo, or rate a pub..." : "Sign in to write a post"}
                  aria-label="Write a pub post"
                />
              </div>

              {showSignInHint || !viewerSignedIn ? (
                <div className="socialComposerNotice" role="status">
                  {viewerSignedIn ? <span>Friends feed opening soon. Your draft has not been posted.</span> : <>
                    <span>Sign in to write and share a post.</span>
                    <Link<string> href={SIGN_IN_HREF} prefetch={false}>Sign in →</Link>
                  </>}
                </div>
              ) : null}

              <div className="socialComposerBar">
                <div className="socialComposerTools">
                  <button
                    type="button"
                    className="socialComposerToolBtn"
                    onClick={() => setShowSignInHint(true)}
                  >
                    <Camera size={14} aria-hidden="true" />
                    Photo
                  </button>
                  <Link href="/map" prefetch={false} className="socialComposerToolBtn">
                    <MapPin size={14} aria-hidden="true" />
                    Tag pub
                  </Link>
                  <Link<string> href={viewerSignedIn ? "/social/list" : SIGN_IN_HREF} prefetch={false} className="socialComposerToolBtn">
                    <Trophy size={14} aria-hidden="true" />
                    Rank a pub
                  </Link>
                </div>
                <button type="submit" className="socialComposerPostBtn">
                  Post
                </button>
              </div>
            </form>

            {/* Activity Filter Pills */}
            <nav className="socialFeedFilters" aria-label="Filter social activity">
              {([
                { id: "all", label: "✨ All activity" },
                { id: "crawls", label: "🍻 Crawl threads" },
                { id: "rankings", label: "🏆 Lowest pints" },
              ] as const).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={filter === tab.id}
                  className={filter === tab.id ? "socialFeedFilterBtn isSelected" : "socialFeedFilterBtn"}
                  onClick={() => setFilter(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </nav>

            {/* Crawl Thread Feed Cards */}
            {showCrawls ? (
              <div className="socialBeliStream">
                {crawls.slice(0, 4).map((crawl, index) => {
                  const tone = POSTER_TONES[index % POSTER_TONES.length];
                  const emoji = POSTER_EMOJIS[index % POSTER_EMOJIS.length];
                  const routeHref = `/crawls/${crawl.id}` as Route;
                  const planHref = `/plan?query=${encodeURIComponent(crawl.name)}` as Route;
                  return (
                    <article key={crawl.id} className="socialPostGlassCard">
                      <header className="socialPostGlassHead">
                        <div className="socialPostGlassWho">
                          <span className="socialPostGlassAvatar" aria-hidden="true">
                            {emoji}
                          </span>
                          <div>
                            <div className="socialPostGlassAuthor">
                              <strong>Curated crawl</strong>
                              <span className="socialPostGlassVerb">
                                · {crawl.venueIds.length}-pub route
                              </span>
                            </div>
                            <div className="socialPostGlassMeta">
                              London · {formatCrawlStyleLabel(crawl.crawlStyle)}
                            </div>
                          </div>
                        </div>
                        <Link<string> href={routeHref} prefetch={false} className="socialPostGlassPill">
                          View route
                        </Link>
                      </header>

                      <Link<string> href={routeHref} prefetch={false} className="socialPostGlassPoster" data-tone={tone}>
                        <span className="socialPostGlassPosterEmoji" aria-hidden="true">
                          {emoji}
                        </span>
                        <div className="socialPostGlassPosterCopy">
                          <h3>{crawl.name}</h3>
                          <p>{crawl.blurb}</p>
                        </div>
                      </Link>

                      <footer className="socialPostGlassFoot">
                        {viewerSignedIn ? <button type="button" className="socialPostActionBtn" onClick={() => setNoticeCrawlId(crawl.id)}><Heart size={14} aria-hidden="true" /> Like</button> : <Link<string> href={SIGN_IN_HREF} prefetch={false} className="socialPostActionBtn"><Heart size={14} aria-hidden="true" /> Like</Link>}
                        <Link<string> href={planHref} prefetch={false} className="socialPostActionBtn">
                          <MessageCircle size={14} aria-hidden="true" />
                          Plan with mates
                        </Link>
                        {viewerSignedIn ? <button type="button" className="socialPostActionBtn" onClick={() => setNoticeCrawlId(crawl.id)}><Bookmark size={14} aria-hidden="true" /> Save</button> : <Link<string> href={SIGN_IN_HREF} prefetch={false} className="socialPostActionBtn"><Bookmark size={14} aria-hidden="true" /> Save</Link>}
                      </footer>
                      {noticeCrawlId === crawl.id ? <p className="socialComposerNotice" role="status">Friends feed opening soon.</p> : null}
                    </article>
                  );
                })}
              </div>
            ) : null}


            {showRankings && pints.length > 0 ? (
              <div className="socialBeliStream" aria-label="Lowest London pint prices">
                {pints.slice(0, 6).map((pub, index) => (
                  <article key={pub.venueId} className="socialBeliRankCard">
                    <span className="socialBeliRankNum" aria-label={`Rank ${index + 1}`}>
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <div className="socialBeliRankBody">
                      <div className="socialBeliRankTop">
                        <Link<string>
                          href={`/map?sel=${encodeURIComponent(pub.venueId)}` as Route}
                          prefetch={false}
                          className="socialBeliRankName"
                        >
                          {pub.name}
                        </Link>
                        <PintPriceBadge priceGbp={pub.priceGbp} size="compact" />
                      </div>
                      <p className="socialBeliRankMeta">
                        {pub.borough || "London"}
                        {pub.drinkLabel ? ` · ${pub.drinkLabel}` : ""}
                      </p>
                      <div className="socialBeliRankActions">
                        <Link<string> href={viewerSignedIn ? "/social/list" : SIGN_IN_HREF} prefetch={false} className="socialBeliChipBtn">
                          🍺 Been
                        </Link>
                        <Link<string> href={viewerSignedIn ? "/social/list" : SIGN_IN_HREF} prefetch={false} className="socialBeliChipBtn">
                          📌 Want to try
                        </Link>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            ) : null}
          </section>


          <aside id="social-friends" className="socialBeliRail" aria-label="Friends and pub lists">
            <section className="socialRailGlassCard">
              <div className="socialRailHead">
                <h2>Add friends &amp; find people</h2>
                <button
                  type="button"
                  className="socialRailInviteBtn"
                  onClick={handleInviteMates}
                >
                  <Share2 size={13} aria-hidden="true" />
                  {inviteCopied ? "Copied!" : "Invite mates"}
                </button>
              </div>
              <p className="socialRailSub">
                Search by handle to follow mates, see their crawl photos, and compare pub lists.
              </p>
              {inviteError ? <p role="status">Could not copy the invite link.</p> : null}
              {friendsLaunchEnabled ? <><FindYourLot /><PeopleDirectory /></> : <p className="socialRailSub">Friends feed opening soon.</p>}
            </section>

            <section className="socialRailGlassCard">
              <h2>Your pub list 🏆</h2>
              <p className="socialRailSub">
                Track every London pub you&apos;ve been to, rank your favourites head-to-head, and save spots for Friday.
              </p>
              <div className="socialRailListButtons">
                <Link href="/social/list" prefetch={false} className="socialRailListLink">
                  <span>🍺 Been</span>
                  <ArrowRight size={15} aria-hidden="true" />
                </Link>
                <Link href="/social/list" prefetch={false} className="socialRailListLink">
                  <span>📌 Want to try</span>
                  <ArrowRight size={15} aria-hidden="true" />
                </Link>
                <Link href="/social/leaderboard" prefetch={false} className="socialRailListLink">
                  <span>🏆 Mates board</span>
                  <ArrowRight size={15} aria-hidden="true" />
                </Link>
              </div>
            </section>
          </aside>
        </div>
      </main>
    </div>
  );
}
