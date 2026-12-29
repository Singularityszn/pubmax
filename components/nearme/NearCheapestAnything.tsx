"use client";

import { useId, useMemo, type ReactNode } from "react";
import Link from "next/link";
import { Footprints } from "lucide-react";

import { useSavedChoiceOwner } from "@/components/auth/useSavedChoiceOwner";
import { budgetCeiling } from "@/lib/budgetChoice";
import { PintPriceBadge } from "@/components/PriceBadge";
import { Chip } from "@/components/ui/chip";
import { formatDistance } from "@/lib/formatDistance";
import { formatGbp } from "@/lib/formatGbp";
import {
  cheapestDrinksNearby,
  isComparableNearDrinkMeasure,
  NEAR_DRINK_CHIPS,
  nearDrinkAnswerHeading,
  nearDrinkEmptyLine,
  nearDrinkMeasureLabel,
  nearPintRows,
  type NearDrinkAnswer,
  type NearDrinkChipId,
  type NearDrinkLanes,
  type NearDrinkPoint,
} from "@/lib/nearCheapestAnything";
import { NEAR_GUINNESS_HREF } from "@/lib/nearMeAnswer";

import { venueMapUrl } from "@/lib/venueMapUrl";

import NearDrinkLimits, { useNearDrinkLimits } from "./NearDrinkLimits";
import "./nearPlayful.css";

function AnswerRow({ answer, pintCard, walkIcon }: {
  answer: NearDrinkAnswer;
  pintCard?: boolean;
  walkIcon?: ReactNode;
}) {
  const distance = formatDistance(answer.distanceKm * 1000, {
    roundToMetres: 10,
    metres: (m) => m ? `${m} m` : "Under 10 m",
    kilometres: (km) => `${km.toFixed(1)} km`,
  });
  if (pintCard) return (
    <li className="nmnAnythingRow">
      <Link<string> prefetch={false} className="nmnCard nmnRegionalCard" href={venueMapUrl(answer.id)}>
        <span className="nmnCardMain">
          <span className="nmnCardName">{answer.name}</span>
          <span className="nmnAnythingMeta">{distance} in a straight line</span>
          <span className="nmnAnythingMeta">
            <Footprints size={14} aria-hidden="true" />{answer.walkMinutes} min walk (estimate)
          </span>
        </span>
        <span className="nmnCardPrice">
          <PintPriceBadge priceGbp={answer.priceGbp} venueId={answer.id} />
          <span className="nmnCardView">View pub</span>
        </span>
      </Link>
    </li>
  );
  return (
    <li className="nmnAnythingRow">
      <Link<string> prefetch={false} className="nmnAnythingPub" href={venueMapUrl(answer.id)}>
        {answer.name}
      </Link>
      {/* The figure stays in ink: colour on a price is its pint band, and a
          wine, a coffee or a cola has no band. Its measure sits beside it. */}
      <span className="nmnAnythingFigure">
        {formatGbp(answer.priceGbp)}
        <span className="nmnAnythingMeasure">{` · ${nearDrinkMeasureLabel(answer.measure)}`}</span>
      </span>
      {answer.drinkLabel ? <span className="nmnAnythingDrink">{answer.drinkLabel}</span> : null}
      <span className="nmnAnythingMeta">
        {walkIcon ?? <Footprints size={14} aria-hidden="true" />}
        <span>{`${distance} in a straight line · ${answer.walkMinutes} min walk (estimate)`}</span>
      </span>
    </li>
  );
}

function OtherListedPrices({ answers }: { answers: readonly NearDrinkAnswer[] }) {
  // Keep every row in the page for browser search. Hundreds of rows can share one SVG.
  const maskId = useId();
  const walkIcon = (
    <span
      aria-hidden="true"
      style={{ width: 14, height: 14, flexShrink: 0, backgroundColor: "currentColor", maskImage: `url(#${maskId})` }}
    />
  );
  return (
    <details className="nmnUnrankedPrices">
      <summary>Other listed prices ({answers.length})</summary>
      <p className="nmnAnythingNote">These serving sizes are not comparable, so these prices are not ranked.</p>
      <svg width="0" height="0" aria-hidden="true" style={{ position: "absolute" }}>
        <mask id={maskId} style={{ maskType: "alpha" }}>
          <Footprints size={14} />
        </mask>
      </svg>
      <ul className="nmnAnythingList">
        {answers.map((answer, index) => (
          <AnswerRow key={`${answer.id}-${index}`} answer={answer} walkIcon={walkIcon} />
        ))}
      </ul>
    </details>
  );
}

type Props = {
  centre: { lat: number; lng: number };
  venues: readonly NearDrinkPoint[];
  lanes: NearDrinkLanes;
  initialChip?: NearDrinkChipId;
  pintsOnly?: boolean;
  guinnessLine?: ReactNode;
};

export default function NearCheapestAnything(props: Props) {
  const account = useSavedChoiceOwner();
  const key = `${account.accountRevision}:${account.revision}:${account.owner}:${account.deviceOwner}`;
  return <NearbyDrinkPrices key={key} {...props} account={account} />;
}

function NearbyDrinkPrices({
  centre, venues, lanes, pintsOnly = false, initialChip = "pint", account, guinnessLine,
}: Props & { account: ReturnType<typeof useSavedChoiceOwner> }) {
  const limits = useNearDrinkLimits(account, { chip: initialChip, budget: "any", minutes: 15 });
  const { chip, budget, minutes } = limits.filters;
  const ceiling = budgetCeiling(budget);
  const pintRows = useMemo(() => nearPintRows(venues), [venues]);
  const rows = chip === "pint" ? pintRows : lanes[chip];
  const nearby = useMemo(() => {
    if (!rows) return [];
    const best = cheapestDrinksNearby(centre.lat, centre.lng, venues, rows, minutes);
    const first = best[0];
    if (!pintsOnly || chip !== "pint" || !first) return best;
    const others = venues.filter((venue) => venue.id !== first.id);
    return [...best, ...cheapestDrinksNearby(centre.lat, centre.lng, others, rows, minutes)];
  }, [centre.lat, centre.lng, rows, venues, minutes, pintsOnly, chip]);
  const answers = ceiling === null ? nearby : nearby.filter((answer) => answer.priceGbp <= ceiling);
  const measured = answers.filter((answer) => isComparableNearDrinkMeasure(answer.measure));
  const unmeasured = answers.filter((answer) => !isComparableNearDrinkMeasure(answer.measure));
  const entry = NEAR_DRINK_CHIPS.find((candidate) => candidate.id === chip) ?? NEAR_DRINK_CHIPS[0];

  if (pintsOnly && chip !== "pint") return (
    <div className="nmnIntro">
      <p className="nmnSub">Your saved drink is {entry.label}. We only have a pint search here.</p>
      <Chip onClick={() => limits.edit({ ...limits.filters, chip: "pint" })}>Show pint prices</Chip>
    </div>
  );

  const showGuinness = chip === "pint" && ceiling === null && minutes === 15;
  return <>
    {showGuinness ? guinnessLine : null}
    <section className="nmnAnything" aria-labelledby="near-anything-title" data-testid="near-cheapest-anything">
      {pintsOnly ? <h2 id="near-anything-title" className="nmnPlayfulTitle">Pint prices nearby</h2>
        : <h3 id="near-anything-title" className="nmnPlayfulTitle">Drink prices nearby</h3>}
      {!pintsOnly && <div className="nmnAnythingChips" role="group" aria-label="Pick a drink">
        {NEAR_DRINK_CHIPS.map((candidate) => (
          <Chip
            key={candidate.id}
            aria-pressed={candidate.id === chip}
            onClick={() => limits.edit({ ...limits.filters, chip: candidate.id })}
          >
            {candidate.label}
          </Chip>
        ))}
      </div>}
      <NearDrinkLimits {...limits} />
      <div className="nmnAnythingAnswer" aria-live="polite">
        {(measured.length > 0 || (!pintsOnly && ceiling === null && (!rows || answers.length === 0))) ? <p className="nmnAnythingHeading">{pintsOnly ? `Within about ${minutes} minutes’ walk` : nearDrinkAnswerHeading(chip, minutes)}</p> : null}
        {!rows ? (
          <p className="nmnAnythingEmpty">We could not read listed {entry.answerNoun} prices just now.</p>
        ) : nearby.length === 0 ? (
          <p className="nmnAnythingEmpty">{nearDrinkEmptyLine(chip, minutes)}</p>
        ) : answers.length === 0 && ceiling !== null ? (
          <p className="nmnAnythingEmpty">No listed {entry.answerNoun} at {formatGbp(ceiling)} or less within about {minutes} minutes’ walk.</p>
        ) : (
          <>
            {!pintsOnly && measured.length > 1 ? (
              <p className="nmnAnythingNote">Each size is its own answer. A size is never compared with another.</p>
            ) : null}
            {measured.length > 0 ? (
              <ul className="nmnAnythingList">
                {measured.map((answer) => <AnswerRow key={`${answer.measure}-${answer.id}`} answer={answer} pintCard={pintsOnly} />)}
              </ul>
            ) : null}
            {unmeasured.length > 0 ? <OtherListedPrices answers={unmeasured} /> : null}
          </>
        )}
        {chip === "guinness" ? (
          <p className="nmnAnythingMore">
            <Link<typeof NEAR_GUINNESS_HREF> prefetch={false} href={NEAR_GUINNESS_HREF}>Every listed Guinness</Link>
          </p>
        ) : null}
      </div>
    </section>
  </>;
}
