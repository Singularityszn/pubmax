"use client";

import Link from "next/link";
import { useState } from "react";

import Screen from "@/components/ui/screen";
import { trackEvent } from "@/lib/analytics";

import type { LandingCtaTarget } from "@/lib/analyticsEvents";
import {
  LANDING_PRIMARY_HREF,
  LANDING_PRIMARY_LABEL,
  LANDING_QUIET_DOORS,
} from "@/lib/landingHero";
import type { LandingBudget } from "@/lib/landingBudgetPubs";
import { countPourPubs, type PourLane } from "@/lib/landingPourData";
import type { UkPriceTotals } from "@/lib/ukPriceTotals.server";
import { buildPourMapHref } from "@/lib/landingPourLinks";
import DiscoveryIntentChoices from "@/components/discovery/DiscoveryIntentChoices";

import DesktopPourHero from "./DesktopPourHero";
import LandingBudgetPubs from "./LandingBudgetPubs";

const DEFAULT_MAX_PRICE = 5;

function trackLandingCta(target: LandingCtaTarget) {
  trackEvent("landing_cta_clicked", { target });
}

export default function LandingHero({
  pourLanes,
  priceTotals,
  budgets,
  socialFriendsLaunchEnabled,
}: {
  pourLanes?: readonly PourLane[];
  priceTotals?: UkPriceTotals | null;
  budgets?: readonly LandingBudget[];
  socialFriendsLaunchEnabled: boolean;
}) {
  const [picked, setPicked] = useState<number | null>(null);
  const pints = pourLanes?.find((lane) => lane.id === "beer");
  const pricedPubs = pints ? countPourPubs(pints.priceHistogram, Infinity) : 0;
  const primary = (
    <Link<string>
      prefetch={false}
      href={picked === null ? LANDING_PRIMARY_HREF : buildPourMapHref("beer", picked * 100)}
      onClick={() => trackLandingCta("map")}
    >
      {LANDING_PRIMARY_LABEL}
    </Link>
  );

  return (
    <>
      <DesktopPourHero lanes={pourLanes} priceTotals={priceTotals} socialFriendsLaunchEnabled={socialFriendsLaunchEnabled} />
      <DiscoveryIntentChoices surface="landing" />

      <div className="lpMobileHeroFallback">
        <Screen
          className="lpHero"
          title="Find cheap pints in London pubs"
          titleId="hero-title"
          answer={
            <>
              {pricedPubs > 1 ? (
                <p className="lpPricedPubs">
                  Listed pint prices at <strong>{pricedPubs.toLocaleString("en-GB")}</strong> London pubs, checked in the past 12 months.
                </p>
              ) : null}
              {budgets?.length ? (
                <LandingBudgetPubs budgets={budgets} maxPrice={picked ?? DEFAULT_MAX_PRICE} onBudget={setPicked} />
              ) : null}
            </>
          }
          primary={primary}
          secondary={
            <>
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
        />
      </div>
    </>
  );
}
