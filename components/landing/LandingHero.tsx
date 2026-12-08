"use client";

import type { Route } from "next";

import Link from "next/link";
import { useSyncExternalStore } from "react";

import PriceBadge from "@/components/PriceBadge";
import { landingPriceEvidence } from "@/lib/landingPriceEvidence";
import Screen from "@/components/ui/screen";
import { trackEvent } from "@/lib/analytics";

import type { LandingCtaTarget } from "@/lib/analyticsEvents";
import {
  answerKicker,
  HERO_RAIL_SIZE,
  LANDING_PRIMARY_HREF,
  LANDING_PRIMARY_LABEL,
  LANDING_QUIET_DOORS,
  type LandingAnswerScope,
  type LandingRailRow,
} from "@/lib/landingHero";

import type { LandingCardStation, LandingPubCardData } from "@/lib/landingPubCard";
import type { PourLane } from "@/lib/landingPourData";
import { landingPhotoFor } from "@/lib/landingImagery";
import { readRecentLondonPints, subscribeRecentLondonPints, type RecentLondonPints } from "@/lib/recentLondonPints";

import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { formatPrice } from "@/lib/venues";
import { venueMapUrl } from "@/lib/venueMapUrl";

import DesktopPourHero from "./DesktopPourHero";
import LandingPhoto, { LandingPhotoCredit } from "./LandingPhoto";
import LandingZoneChip from "./LandingZoneChip";

const desktopQuery = "(min-width: 768px)";
function subscribeDesktop(callback: () => void) {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
}
function isDesktop() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia(desktopQuery).matches;
}
function serverDesktop() { return false; }

/** What the card really paints at: the answer column, capped at the card. */
const ANSWER_PHOTO_SIZES = "(max-width: 959px) calc(100vw - 2rem), 480px";
const ANSWER_PHOTO_PRELOAD_MEDIA = "all";
function trackLandingCta(target: LandingCtaTarget) {
  trackEvent("landing_cta_clicked", { target });
}

/** What the card prints, whichever lane it came from. */
type Answer = {
  id: string;
  name: string;
  area: string;
  primaryBorough: string;
  priceGbp: number;
  /** "a pint of Pravha" for the anchor; the slim index names no pint. */
  pintName: string | null;
  /** The pint's own drink page, when one publishes (lib/landingPubCard.ts). */
  drinkHref: Route | null;
  scope: LandingAnswerScope;
  /** The anchor's nearest station and fare zone; a near-you answer has none. */
  station: LandingCardStation | null;
  walkMinutes?: number;
  /**
   * What the near-you answer is worth against the reader's doorstep pub
   * (nearSavingLine, lib/nearMeAnswer.ts), with that pub's own evidence: the
   * line prints its price, so it prints who listed it and when, or why it
   * cannot. Only an answer from the reader's own fix carries one; the anchor
   * never does.
   */
  saving?: { line: string; name: string } | null;
  rail: LandingRailRow[];
};

function anchorAnswer(card: LandingPubCardData, rail: LandingRailRow[]): Answer {
  return {
    id: card.id,
    name: card.name,
    area: card.area,
    primaryBorough: card.primaryBorough,
    priceGbp: card.priceGbp,
    pintName: card.pintName,
    drinkHref: card.drinkHref,
    scope: "anchor",
    station: card.station,
    rail,
  };
}

function nearAnswer({ ranked, savingLine }: RecentLondonPints): Answer | null {
  const [first, ...rest] = ranked.cards;
  if (!first || ranked.scope === "none") return null;
  return {
    id: first.id,
    name: first.name,
    area: first.borough,
    primaryBorough: first.borough,
    priceGbp: first.cheapestPrice,
    pintName: null,
    drinkHref: null,
    scope: ranked.scope,
    station: null,
    walkMinutes: first.walkMinutes,
    saving: savingLine && ranked.nearest ? { name: ranked.nearest.name, line: savingLine } : null,
    rail: rest.slice(0, HERO_RAIL_SIZE).map((card) => {
      const priceGbp = card.cheapestPrice;
      return {
        id: card.id,
        name: card.name,
        area: card.borough,
        primaryBorough: card.borough,
        priceGbp,
        evidence: landingPriceEvidence(priceGbp, undefined, card),
        walkMinutes: card.walkMinutes,
      };
    }),
  };
}

export default function LandingHero({
  card,
  rail,
  pourLanes,
  socialFriendsLaunchEnabled = true,
}: {
  /** The one real pub, or null when the data cannot back one. */
  card: LandingPubCardData | null;
  rail: LandingRailRow[];
  pourLanes?: readonly PourLane[];
  socialFriendsLaunchEnabled?: boolean;
}) {
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, serverDesktop);
  const recent = useSyncExternalStore(subscribeRecentLondonPints, readRecentLondonPints, () => null);
  const nearby = recent && nearAnswer(recent);

  const primary = (
    <Link<string>
      prefetch={false}
      href={LANDING_PRIMARY_HREF}
      onClick={() => trackLandingCta("plan")}
    >
      {LANDING_PRIMARY_LABEL}
    </Link>
  );


  return (
    <>
      {desktop ? <DesktopPourHero lanes={pourLanes} socialFriendsLaunchEnabled={socialFriendsLaunchEnabled} /> : null}

      <div className="lpMobileHeroFallback">
        <Screen
          className="lpHero"
          title="Find your next pub"
          titleId="hero-title"
          primary={primary}
          secondary={
            <>
              <Link prefetch={false} href="/map" onClick={() => trackLandingCta("map")}>
                Open the map
              </Link>
              {LANDING_QUIET_DOORS.map((door) => (
                <Link<string>
                  key={door.href}
                  prefetch={false}
                  href={door.href}
                  className={door.className}
                  onClick={() => trackLandingCta(door.cta)}
                >
                  {door.label}
                </Link>
              ))}
            </>
          }
        >
          {card && (recent && nearby ? (
            <AnswerCard key={recent.locatedAt} answer={nearby} />
          ) : <AnswerCard answer={anchorAnswer(card, rail)} />)}
        </Screen>
      </div>
    </>
  );
}

function AnswerCard({ answer }: { answer: Answer }) {
  const resolved = landingPhotoFor({ venueId: answer.id });
  const photo = resolved?.scope === "pub" ? resolved : null;
  const contextLabel = answerKicker(answer.scope);
  const walk = answer.walkMinutes != null ? `${answer.walkMinutes} min walk` : null;
  return (
    <article
      className={
        photo
          ? "lpPubCard lpAnswerCard lpPubCard--photo"
          : "lpPubCard lpAnswerCard"
      }
      aria-labelledby="lp-answer-name"
    >
      {photo ? (
        <LandingPhoto
          resolved={photo}
          sizes={ANSWER_PHOTO_SIZES}
          preloadMedia={ANSWER_PHOTO_PRELOAD_MEDIA}
        />
      ) : null}
      <h2 className="lpPubName" id="lp-answer-name">
        <Link<string> prefetch={false} href={venueMapUrl(answer.id)}>
          {answer.name}
        </Link>
      </h2>
      <p className="lpPubPrice">
        {/* The figure wears its BAND (lib/priceBand.ts) and nothing else. */}
        <PriceBadge variant="current" band={priceBand(answer.priceGbp, priceBandAreaForVenue(answer.id))}>
          {formatPrice(answer.priceGbp)}
        </PriceBadge>
        {answer.drinkHref ? (
          <Link<string> prefetch={false} href={answer.drinkHref} className="lpPubPint">
            {answer.pintName}
          </Link>
        ) : (
          <span className="lpPubPint">{answer.pintName ?? "cheapest pint"}</span>
        )}
      </p>
      <div className="lpAnswerContext">
        <p className="lpNearLine">
          {contextLabel}
          {walk ? <span className="lpAnswerWalk"> · {walk}</span> : null}
        </p>
        {answer.station ? <LandingZoneChip station={answer.station} /> : null}
      </div>
      {answer.saving ? (
        <>
          <p className="lpSaving" data-testid="landing-saving-line">
            {answer.saving.line}
          </p>

        </>
      ) : null}

      {photo ? <LandingPhotoCredit resolved={photo} className="lpPhotoCredit" /> : null}
    </article>
  );
}
