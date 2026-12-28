"use client";

import { PROFILE_CRAWLS_SECTION } from "@/lib/authorCrawlList";
import type { Route } from "next";
import { ICON_SIZE } from "@/lib/iconScale";
import { Camera, MapPin } from "lucide-react";
import Link from "next/link";
import { type ReactNode } from "react";

import FoundingMemberMark from "@/components/founding/FoundingMemberMark";
import ProfileCoverCarousel from "@/components/profile/ProfileCoverCarousel";
import HandleAvatar from "@/components/profile/HandleAvatar";
import ProfileSocialLinks from "@/components/profile/ProfileSocialLinks";
import SampleSkeleton from "@/components/ui/sample-skeleton";
import { SAMPLE_PIXEL, useIsSample } from "@/components/ui/sample-skeleton-context";
import { profilePath } from "@/lib/appLink";
import { displayHandle } from "@/lib/handleDisplay";
import { profileCoverUrls } from "@/lib/profileCovers";
import {
  computeBadges,
  formatCheapestPint,
  formatStatCount,
  type Badge,
  type Profile,
  type ProfileDrop,
  type ProfileStats,
} from "@/lib/profiles";
import type { PublicSocialLink } from "@/lib/socialConnections";
import VerifiedContributorMark from "./VerifiedContributorMark";
import VerifiedContributorShare from "./VerifiedContributorShare";
import "./profileHeaderOwn.css";

type ProfileHeaderProps = {
  profile: Profile;
  stats: ProfileStats;
  pintStatsUnavailable?: boolean;
  viewerState?: "loading" | "resolved";
  socialLinks?: readonly PublicSocialLink[];
  /** TRI-STATE: a number counts, null is a read that could not answer, and an
   *  omitted prop falls back to the drop-derived figure. */
  crawls?: number | null;
  memories?: number;
  followers?: number;
  following?: number;
  posts?: number;
  /** The owner's points total, only on their own profile once the read answers. */
  points?: number;
  /** The owner's way to a new photo: the camera on the face. */
  onChangePhoto?: () => void;
  drops?: readonly ProfileDrop[];
  actions?: ReactNode;
  sectionLinks?: { timeline: boolean; crawls: boolean; memories: boolean };
  verifiedContributor?: boolean;
  showContributorShare?: boolean;
};

/**
 * One statistic and the surface it counts. The visible text stays the bare
 * label and figure, so the grid still scans as a grid; the accessible name
 * carries where the tap goes, because "14" read aloud on its own is not a
 * destination.
 */
function ProfileStatTile({
  label,
  value,
  href,
  hint,
}: {
  label: string;
  value: number | string;
  href?: Route;
  hint: string;
}) {
  // The sample ships in the server HTML, so a crawler would follow its links.
  const sampled = useIsSample();
  const content = <><span className="profileStatLabel">{label}</span><strong className="profileStatValue">{value}</strong></>;
  return (
    <div className="profileStat" role="listitem">
      {href && !sampled ? (
        <Link<string> className="profileStatLink" data-pressable href={href} aria-label={`${label}: ${value}. ${hint}.`}>
          {content}
        </Link>
      ) : <div className="profileStatLink" aria-label={`${label}: ${value}.`}>{content}</div>}
    </div>
  );
}

// The loading header is the real card with these values, painted out by
// SampleSkeleton: the same cover band, face, name, handle and six tiles the
// answer will fill, so nothing moves when it lands. Neutral on purpose, and a
// clear pixel for the face so the circle draws as a block.
const SAMPLE_PROFILE: Profile = {
  handle: "handle",
  displayName: "Display name",
  avatarUrl: SAMPLE_PIXEL,
};

const SAMPLE_STATS: ProfileStats = {
  pintsLogged: 0,
  cheapestPintGbp: null,
  crawlsPosted: 0,
  memoriesPosted: 0,
};

function ProfileHeaderLoading() {
  return (
    <SampleSkeleton label="Loading profile" className="profileHeaderLoading">
      <ProfileHeaderCard
        profile={SAMPLE_PROFILE}
        stats={SAMPLE_STATS}
        followers={0}
        following={0}
      />
    </SampleSkeleton>
  );
}

/**
 * The three things a person says about themselves, in the order a stranger
 * reads them: what they drink, what they are into, where they work. Each is
 * optional and prints only when its owner filled it in - an absent line says
 * nothing rather than inviting the reader to guess.
 */
function cardFacts(profile: Profile): Array<{ id: string; label: string; value: string }> {
  return [
    { id: "drink", label: "Drinks", value: profile.favouriteDrink ?? "" },
    { id: "into", label: "Into", value: profile.interests ?? "" },
    { id: "work", label: "Works at", value: profile.workplace ?? "" },
  ].filter((fact) => fact.value.trim().length > 0);
}

export default function ProfileHeader({
  viewerState = "resolved",
  ...props
}: ProfileHeaderProps) {
  if (viewerState === "loading") return <ProfileHeaderLoading />;
  return <ProfileHeaderCard {...props} />;
}

function ProfileHeaderCard({
  profile,
  stats,
  pintStatsUnavailable = false,
  socialLinks,
  crawls,
  memories,
  followers,
  following,
  posts,
  points,
  onChangePhoto,
  drops,
  actions,
  sectionLinks,
  verifiedContributor,
  showContributorShare,
}: Omit<ProfileHeaderProps, "viewerState">) {
  const { handle, displayName, homeCity, bio, avatarUrl, foundingMemberNumber } = profile;

  // The backdrop is a rotation of up to five, and `profileCoverUrls` is the ONE
  // place the list and the single back-compat cover are reconciled.
  const covers = profileCoverUrls(profile);
  const showCover = covers.length > 0;
  const facts = cardFacts(profile);
  // Tiles link within this profile, so /u/you keeps its own sentinel route
  // rather than bouncing a signed-in reader to a handle they have not claimed.
  const profileBase = profilePath(handle);
  // Sub-pages and anchors of /u/[handle], a dynamic route.
  const profileHref = (suffix: string): Route => `${profileBase}${suffix}` as Route;

  const crawlsPosted =
    crawls === null
      ? null
      : typeof crawls === "number"
        ? crawls
        : stats.crawlsPosted ?? 0;
  const memoriesPosted =
    typeof memories === "number" ? memories : stats.memoriesPosted ?? 0;

  const earnedBadges: Badge[] = pintStatsUnavailable ? [] : computeBadges(drops, stats).filter((b) => b.earned);

  const followStats = (
    <>
      {typeof followers === "number" ? (
        <ProfileStatTile
          label="Followers"
          value={followers}
          href={profileHref("/people/followers")}
          hint="See who follows this handle"
        />
      ) : null}
      {typeof following === "number" ? (
        <ProfileStatTile
          label="Following"
          value={following}
          href={profileHref("/people/following")}
          hint="See who this handle follows"
        />
      ) : null}
      {typeof points === "number" ? (
        <ProfileStatTile
          label="Points"
          value={points.toLocaleString("en-GB")}
          href={profileHref("#points-level")}
          hint="Open your points"
        />
      ) : null}
    </>
  );
  // Posts, Followers, Following and the owner's Points read as one row.
  const socialRow = typeof posts === "number" || typeof points === "number";
  const avatar = (
    <HandleAvatar
      key={handle}
      handle={handle}
      displayName={displayName}
      avatarUrl={avatarUrl}
      className="profileAvatar profileAvatarFallback"
      imageClassName="profileAvatar"
      size={176}
    />
  );

  return (
    <header className={`profileHeader${showCover ? " profileHeaderWithCover" : ""}`}>
      {/* The banner band. It is a BAND in normal flow rather than an absolute
          strip behind the card, because its rendered aspect has to be the
          cropper's aspect: what an owner framed is what a reader sees, and a
          fixed height over a fluid width is exactly how a name gets cut in
          half. An unfilled slot wears the house cover, so a new profile still reads as a card. */}
      <div className="profileCover" aria-hidden="true" data-sample-block="">
        {showCover ? (
          <>
            <ProfileCoverCarousel key={handle} covers={covers} />
            <span className="profileCoverFalloff" />
          </>
        ) : (
          <div className="profileCoverDefault">
            <span className="profileCoverWordmark">PUBMAXX</span>
            <span className="profileCoverMotto">Good pubs.<br />Better company.</span>
          </div>
        )}
      </div>

      {/* The hero: the face over the band's edge, the name beside it, and the
          bio as the opening line directly under both. */}
      <div className="profileHeroBody">
        <div className="profileIdentity">
          {onChangePhoto ? (
            <span className="profileAvatarFrame">
              {avatar}
              <button type="button" className="profileAvatarCamera" aria-label="Change profile photo" onClick={onChangePhoto}>
                <Camera size={ICON_SIZE.control} aria-hidden="true" />
              </button>
            </span>
          ) : avatar}

          <div className="profileNames">
            <h1 className="profileDisplayName">{displayName}</h1>
            <p className="profileHandle">{displayHandle(handle)}</p>
            {homeCity ? (
              <p className="profileHomeCity">
                <MapPin size={14} aria-hidden="true" />{" "}
                {homeCity}
              </p>
            ) : null}
            {/* Beside the name, because that is what it is about: when this
                person arrived. It is not a badge in the earned-badge row below,
                which is a ladder of things somebody DID. */}
            <FoundingMemberMark number={foundingMemberNumber} />
          </div>

          {actions ? <div className="profileActions">{actions}</div> : null}
        </div>

        {bio ? <p className="profileBio">{bio}</p> : null}

        {facts.length ? (
          <dl className="profileCardFacts">
            {facts.map((fact) => (
              <div key={fact.id} className={`profileCardFact profileCardFact--${fact.id}`}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}

        <ProfileSocialLinks links={socialLinks ?? []} />

        {verifiedContributor ? (
          <div className="verifiedContributorProfile">
            <VerifiedContributorMark explain />
            {showContributorShare ? <VerifiedContributorShare /> : null}
          </div>
        ) : null}

        {earnedBadges.length ? (
          <ul className="profileBadges" aria-label="Badges earned">
            {earnedBadges.map((badge) => (
              <li
                key={badge.id}
                className="profileBadge"
                title={`${badge.label}: ${badge.description}`}
              >
                <span aria-hidden="true" className="profileBadgeDot" />
                <span className="profileBadgeLabel">{badge.label}</span>
                <span className="profileBadgeDesc">{badge.description}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {socialRow ? (
        <div className="profileStats profileSocialStats" role="list" aria-label="Social statistics">
          {typeof posts === "number" ? (
            <ProfileStatTile label="Posts" value={posts} href={profileHref("#posts")} hint="Open Social posts" />
          ) : null}
          {followStats}
        </div>
      ) : null}

      {/* A statistic opens only a section this page can render. Private or
          absent sections keep their figures without a destination. */}
      <div className="profileStats" role="list" aria-label="Profile statistics">
        <ProfileStatTile
          label="Pints logged"
          value={pintStatsUnavailable ? "Couldn't check" : stats.pintsLogged}
          href={sectionLinks?.timeline ? profileHref("#timeline") : undefined}
          hint="Open the pint timeline"
        />
        <ProfileStatTile
          label="Cheapest pint"
          value={pintStatsUnavailable ? "Couldn't check" : formatCheapestPint(stats.cheapestPintGbp)}
          href={sectionLinks?.timeline ? profileHref("#timeline") : undefined}
          hint="Open the pint timeline"
        />
        {socialRow ? null : followStats}
        <ProfileStatTile
          label="Crawls"
          value={formatStatCount(crawlsPosted)}
          href={sectionLinks?.crawls ? profileHref(`#${PROFILE_CRAWLS_SECTION}`) : undefined}
          hint="Open the crawls"
        />
        <ProfileStatTile
          label="Memories"
          value={pintStatsUnavailable ? "Couldn't check" : memoriesPosted}
          href={sectionLinks?.memories ? profileHref("#night-memories") : undefined}
          hint="Open night memories"
        />
      </div>
    </header>
  );
}
