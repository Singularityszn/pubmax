"use client";

import type { Route } from "next";
import { priceSourceOf } from "@/lib/priceSourceLink";
import PriceSourceName from "@/components/venue/PriceSourceName";
import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";

import PriceBadge from "@/components/PriceBadge";
import { landingPriceEvidence, landingReadDay } from "@/lib/landingPriceEvidence";
import Kicker from "@/components/ui/kicker";
import Screen from "@/components/ui/screen";
import { trackEvent } from "@/lib/analytics";
import { demoContentEnabled } from "@/lib/demoContent";
import { PROVENANCE_LABEL } from "@/lib/provenanceLabels";
import type { LandingCtaTarget } from "@/lib/analyticsEvents";
import {
  answerKicker,
  archiveMovementLine,
  HERO_RAIL_SIZE,
  LANDING_INTRO,
  LANDING_PRIMARY_HREF,
  LANDING_PRIMARY_LABEL,
  LANDING_QUIET_DOORS,
  type AnswerPublisher,
  type LandingAnswerScope,
  type LandingArchiveIndex,
  type LandingArchiveThen,
  type LandingRailRow,
} from "@/lib/landingHero";
import { comparatorEvidenceFor, readLandingEvidence, settleEachRead } from "@/lib/landingEvidenceRead";
import type { LandingCardStation, LandingPubCardData } from "@/lib/landingPubCard";
import { landingPhotoFor } from "@/lib/landingImagery";
import { readRecentLondonPints, subscribeRecentLondonPints, type RecentLondonPints } from "@/lib/recentLondonPints";
import type { NearMeCard } from "@/lib/nearMeAnswer";
import { PRICE_NOT_COMPARED_LINE } from "@/lib/priceMovementLine";
import { priceStandingLabel, priceStandingNote, type PriceStanding } from "@/lib/priceTier";
import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { formatPrice } from "@/lib/venues";
import { venueMapUrl } from "@/lib/venueMapUrl";

import LandingPhoto, { LandingPhotoCredit } from "./LandingPhoto";
import LandingZoneChip from "./LandingZoneChip";

/** What the card really paints at: the answer column, capped at the card. */
const ANSWER_PHOTO_SIZES = "(max-width: 959px) calc(100vw - 2rem), 480px";
const ANSWER_PHOTO_PRELOAD_MEDIA = "all";
function trackLandingCta(target: LandingCtaTarget) {
  trackEvent("landing_cta_clicked", { target });
}

/**
 * What the card knows about who listed the price. The anchor arrives
 * resolved; a near-you answer is `loading` until the venue read answers, and
 * `unavailable` when that read could not be run, which is not the same thing
 * as a pub nobody has listed.
 */
type Evidence =
  | "loading"
  | "unavailable"
  | { publisher: AnswerPublisher | null; standing: PriceStanding; observedOn: string | null };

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
  saving?: { line: string; name: string; evidence: Evidence } | null;
  evidence: Evidence;
  then: LandingArchiveThen | null;
  rail: LandingRailRow[];
};

function anchorAnswer(
  card: LandingPubCardData,
  rail: LandingRailRow[],
  archive: LandingArchiveIndex,
): Answer {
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
    evidence: { publisher: card.publisher, standing: card.standing, observedOn: card.observedOn },
    // The index holds the anchor's own then row with its printed labels.
    then: archive[card.id] ?? null,
    rail,
  };
}

function nearAnswer({ ranked, savingLine }: RecentLondonPints, archive: LandingArchiveIndex): Answer | null {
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
    saving: savingLine && ranked.nearest ? { name: ranked.nearest.name, line: savingLine, evidence: "loading" } : null,
    evidence: "loading",
    then: archive[first.id] ?? null,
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
        hasThen: card.id in archive,
      };
    }),
  };
}

export default function LandingHero({
  card,
  archive,
  rail,
}: {
  /** The one real pub, or null when the data cannot back one. */
  card: LandingPubCardData | null;
  archive: LandingArchiveIndex;
  rail: LandingRailRow[];
}) {
  const recent = useSyncExternalStore(subscribeRecentLondonPints, readRecentLondonPints, () => null);
  const nearby = recent && nearAnswer(recent, archive);
  const primary = (
    <Link
      prefetch={false}
      href={LANDING_PRIMARY_HREF}
      onClick={() => trackLandingCta("plan")}
    >
      {LANDING_PRIMARY_LABEL}
    </Link>
  );

  return (
    <Screen
      className="lpHero"
      title="Plan the night. See the pint prices."
      titleId="hero-title"
      lede={LANDING_INTRO}
      primary={primary}
      secondary={
        <>
          <Link prefetch={false} href="/map" onClick={() => trackLandingCta("map")}>
            Open the map
          </Link>
          {LANDING_QUIET_DOORS.map((door) => (
            <Link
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
        <NearbyCard key={recent.locatedAt} answer={nearby} nearest={recent.ranked.nearest} />
      ) : <AnswerCard answer={anchorAnswer(card, rail, archive)} />)}
    </Screen>
  );
}

function NearbyCard({ answer, nearest }: { answer: Answer; nearest: NearMeCard | null }) {
  const [evidence, setEvidence] = useState<Evidence>("loading");
  const [savingEvidence, setSavingEvidence] = useState<Evidence>("loading");
  const { id, priceGbp } = answer;
  const hasSaving = Boolean(answer.saving);
  useEffect(() => {
    const controller = new AbortController();
    settleEachRead(() => !controller.signal.aborted, [
      { read: readLandingEvidence(id, priceGbp, controller.signal), apply: setEvidence },
      ...(hasSaving && nearest ? [{
        read: readLandingEvidence(nearest.id, nearest.cheapestPrice, controller.signal, comparatorEvidenceFor),
        apply: setSavingEvidence,
      }] : []),
    ]);
    return () => controller.abort();
  }, [id, priceGbp, nearest, hasSaving]);

  return <AnswerCard answer={{
    ...answer, evidence,
    saving: answer.saving && { ...answer.saving, evidence: savingEvidence },
  }} />;
}

function sourceLine(evidence: Evidence): string {
  if (evidence === "loading") return "Checking who listed it";
  if (evidence === "unavailable") return "Publisher could not be checked";
  return evidence.publisher ? "" : "Publisher not recorded";
}

/** The read day after the publisher. "Link unavailable." has already closed a sentence. */
function readClause(evidence: Evidence, publisher: AnswerPublisher | null, observedOn: string | null): string {
  const refused = publisher !== null && priceSourceOf(publisher.label, publisher.url).kind === "refused";
  if (observedOn) return refused ? ` Source read ${landingReadDay(observedOn)}.` : `, source read ${landingReadDay(observedOn)}.`;
  if (typeof evidence !== "object") return ".";
  return refused ? " Read day not recorded." : ", read day not recorded.";
}

/** The doorstep pub's evidence under the saving line, in the card's own words. */
function SavingSource({ name, evidence }: { name: string; evidence: Evidence }) {
  const publisher = typeof evidence === "object" ? evidence.publisher : null;
  const observedOn = typeof evidence === "object" ? evidence.observedOn : null;
  return (
    // lpPubSource: the card's own source line style, link and tap target too.
    <p className="lpPubSource lpSavingSource" data-testid="landing-saving-source">
      {name}:{" "}
      {publisher ? (
        <>
          Listed by{" "}
          <PriceSourceName label={publisher.label} url={publisher.url} />
        </>
      ) : (
        sourceLine(evidence)
      )}
      {readClause(evidence, publisher, observedOn)}
    </p>
  );
}

function AnswerCard({ answer }: { answer: Answer }) {
  const resolved = landingPhotoFor({ venueId: answer.id });
  const photo = resolved?.scope === "pub" ? resolved : null;
  const kicker = answerKicker(answer.scope);
  const walk = answer.walkMinutes != null ? `${answer.walkMinutes} min walk` : null;
  const evidence = answer.evidence;
  const publisher = typeof evidence === "object" ? evidence.publisher : null;
  const standing = typeof evidence === "object" ? evidence.standing : null;
  // The day THIS pub's row was read. No day prints until the evidence names
  // one, and none for a row that records no read.
  const observedOn = typeof evidence === "object" ? evidence.observedOn : null;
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
      <div className="lpAnswerHead">
        <Kicker>
          {kicker}
          {walk ? <span className="lpAnswerWalk"> · {walk}</span> : null}
        </Kicker>
        {answer.station ? <LandingZoneChip station={answer.station} /> : null}
      </div>
      <h2 className="lpPubName" id="lp-answer-name">
        <Link prefetch={false} href={venueMapUrl(answer.id)}>
          {answer.name}
        </Link>
      </h2>
      <p className="lpPubPrice">
        {/* The figure wears its BAND (lib/priceBand.ts) and nothing else. */}
        <PriceBadge variant="current" band={priceBand(answer.priceGbp, priceBandAreaForVenue(answer.id))}>
          {formatPrice(answer.priceGbp)}
        </PriceBadge>
        {answer.drinkHref ? (
          <Link prefetch={false} href={answer.drinkHref} className="lpPubPint">
            {answer.pintName}
          </Link>
        ) : (
          <span className="lpPubPint">{answer.pintName ?? "cheapest pint"}</span>
        )}
      </p>
      {answer.saving ? (
        <>
          <p className="lpSaving" data-testid="landing-saving-line">
            {answer.saving.line}
          </p>
          <SavingSource name={answer.saving.name} evidence={answer.saving.evidence} />
        </>
      ) : null}
      <p className="lpPubSource">
        {publisher ? (
          <>
            Listed by{" "}
            <PriceSourceName label={publisher.label} url={publisher.url} />
          </>
        ) : (
          sourceLine(evidence)
        )}
        {readClause(evidence, publisher, observedOn)}
        {" Current price may differ."}
        {demoContentEnabled() ? <> {PROVENANCE_LABEL.demo} labels mark seeded examples.</> : null}
      </p>
      {standing ? (
        <span className="lpStanding" data-standing={standing} title={priceStandingNote(standing)}>
          <span className="lpStandingDot" aria-hidden="true" />
          {priceStandingLabel(standing)}
        </span>
      ) : null}
      {answer.then ? (
        <details className="lpEarlierPrices">
          <summary>Earlier prices</summary>
          <p className="lpPubThen">
            <strong>{formatPrice(answer.then.priceGbp)}</strong> in {answer.then.observedMonth}.{" "}
            {archiveMovementLine(answer.then, answer.priceGbp) ?? PRICE_NOT_COMPARED_LINE}
          </p>
          <p className="lpPubThenSource">
            <PriceSourceName label={answer.then.source.label} url={answer.then.source.url} />
            , {answer.then.observedDay}
          </p>
        </details>
      ) : null}
      {photo ? <LandingPhotoCredit resolved={photo} className="lpPhotoCredit" /> : null}
    </article>
  );
}
