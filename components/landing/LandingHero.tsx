"use client";

import Link from "next/link";
import type { ReactNode } from "react";

import Screen from "@/components/ui/screen";
import { trackEvent } from "@/lib/analytics";

import type { LandingCtaTarget } from "@/lib/analyticsEvents";
import {
  LANDING_PRIMARY_HREF,
  LANDING_PRIMARY_LABEL,
  LANDING_QUIET_DOORS,
} from "@/lib/landingHero";
import { countPourPubs, type PourLane } from "@/lib/landingPourData";
import type { UkPriceTotals } from "@/lib/ukPriceTotals.server";
import DiscoveryIntentChoices from "@/components/discovery/DiscoveryIntentChoices";

import DesktopPourHero from "./DesktopPourHero";

function trackLandingCta(target: LandingCtaTarget) {
  trackEvent("landing_cta_clicked", { target });
}

export default function LandingHero({
  pourLanes,
  priceTotals,
  mapArt,
  socialFriendsLaunchEnabled,
}: {
  pourLanes?: readonly PourLane[];
  priceTotals?: UkPriceTotals | null;
  /** The drawn map, rendered on the server so its paths stay out of the bundle. */
  mapArt?: ReactNode;
  socialFriendsLaunchEnabled: boolean;
}) {
  const pints = pourLanes?.find((lane) => lane.id === "beer");
  const pricedPubs = pints ? countPourPubs(pints.priceHistogram, Infinity) : 0;
  const primary = (
    <Link<string>
      prefetch={false}
      href={LANDING_PRIMARY_HREF}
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
              {mapArt ? (
                <Link<string>
                  prefetch={false}
                  href={LANDING_PRIMARY_HREF}
                  className="lpMapDoor"
                  aria-label="See London pubs on the map"
                  onClick={() => trackLandingCta("map")}
                >
                  {mapArt}
                </Link>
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
