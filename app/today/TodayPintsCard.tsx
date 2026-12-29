"use client";

// The map's Area-button derivation surfaced on the morning brief. The server
// precomputes a tight five for every area, so this reads the viewer's remembered
// area and swaps to the matching precomputed list (no venue data ships to the
// browser, the swap is instant, and the first paint always matches SSR: the
// central default).
//
// Copy claims "near you" only for a resolved remembered patch.
// Every row deep-links to its venue on the map. An area with no verified
// prices renders nothing, never an empty box.

import Link from "next/link";
import PriceBadge from "@/components/PriceBadge";

import { priceBand, priceBandAreaForVenue } from "@/lib/priceBand";
import { useEffect, useState } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { ArrowRight } from "lucide-react";

import { readRememberedArea } from "@/lib/nightPatches";
import { AREA_NEARBY_ROW_TAG } from "@/lib/venueTruth";

import { TODAY_TEXT_BUTTON_CLASS } from "./todayTextButton";

import {
  resolveTodayPintsPatchId,
  todayPintsHeading,
  type TodayPintsIndex,
  type TodayPintsModule,
} from "./todayPints";

type Props = {
  index: TodayPintsIndex;
};

type TodayPintsView = {
  pints: TodayPintsModule | null;
  hasRememberedLocality: boolean;
};

function viewFor(
  index: TodayPintsIndex,
  remembered: Parameters<typeof resolveTodayPintsPatchId>[0],
): TodayPintsView {
  const id = resolveTodayPintsPatchId(remembered, index);
  return {
    pints: id ? (index[id] ?? null) : null,
    hasRememberedLocality:
      remembered?.kind === "patch" && id === remembered.id,
  };
}

function sectionLine(hasRememberedLocality: boolean): string {
  const scope = hasRememberedLocality
    ? "Lowest prices near you"
    : "Lowest prices in central London";
  // The bundle is named as a snapshot, never dressed up as tonight's reading:
  // "Last collected" invited a reader to take a months-old figure as current.
  return `${scope}.`;
}

export default function TodayPintsCard({ index }: Props) {
  const [view, setView] = useState<TodayPintsView>(() => viewFor(index, null));

  useEffect(() => {
    // Deferred read (matches PicksCard): localStorage is the external sync, so the
    // first paint stays on the central default from SSR, then settles to the
    // remembered area on the next microtask.
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      setView(viewFor(index, readRememberedArea()));
    });
    return () => {
      cancelled = true;
    };
  }, [index]);

  if (!view.pints) return null;
  const { pints, hasRememberedLocality } = view;

  return (
    <section className="todayCard" aria-labelledby="today-pints-title" data-testid="today-pints">
      <h2 className="todayCardTitle" id="today-pints-title">
        {todayPintsHeading(pints)}
      </h2>
      <p className="todayCardLine">
        {sectionLine(hasRememberedLocality)}
      </p>

      <ul className="todayPintList">
        {pints.rows.map((row) => (
          <li key={row.id} className="todayPintRow">
            <Link<string> className="todayPintLink pressable" href={row.mapHref}>
              <span className="todayPintName">
                {/* The name carries the hover underline on its own. Text
                    decoration propagates to in-flow children and a child cannot
                    cancel it, so underlining the whole row would drag the
                    qualifier under with it. */}
                <span className="todayPintNameText">{row.name}</span>
                {/* The heading names one area. A row that only sits NEAR it says
                    so on its own row rather than borrowing the heading's claim
                    (lib/venueTruth.ts, "nearby is not inside"). */}
                {row.areaRelation === "nearby" ? (
                  <span className="todayPintNearby">{AREA_NEARBY_ROW_TAG}</span>
                ) : null}
              </span>
              <PriceBadge
                className="todayPintPrice"
                band={priceBand(row.price, priceBandAreaForVenue(row.id))}
              >
                {row.priceLabel}
              </PriceBadge>
            </Link>
            <p className="todayPriceEvidence">
              {row.priceEvidence?.drinkLabel || "Drink not recorded"}{row.priceEvidence?.servingSize ? ` · ${row.priceEvidence?.servingSize}` : ""}
            </p>

          </li>
        ))}
      </ul>

      <p className="todayCardFootRow">
        <Link href="/map" className={TODAY_TEXT_BUTTON_CLASS}>
          Change area
          <ArrowRight size={ICON_SIZE.inline} aria-hidden="true" />
        </Link>
        <Link prefetch={false} href="/price-pulse" className={TODAY_TEXT_BUTTON_CLASS}>
          Price Pulse
          <ArrowRight size={ICON_SIZE.inline} aria-hidden="true" />
        </Link>
      </p>
    </section>
  );
}
