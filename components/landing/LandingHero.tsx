"use client";

import Link from "next/link";

import Screen from "@/components/ui/screen";
import { trackEvent } from "@/lib/analytics";

import type { LandingCtaTarget } from "@/lib/analyticsEvents";
import {
  LANDING_PRIMARY_HREF,
  LANDING_PRIMARY_LABEL,
  LANDING_QUIET_DOORS,
} from "@/lib/landingHero";
import type { PourLane } from "@/lib/landingPourData";
import DiscoveryIntentChoices from "@/components/discovery/DiscoveryIntentChoices";

import DesktopPourHero from "./DesktopPourHero";

function trackLandingCta(target: LandingCtaTarget) {
  trackEvent("landing_cta_clicked", { target });
}

export default function LandingHero({
  pourLanes,
  socialFriendsLaunchEnabled,
}: {
  pourLanes?: readonly PourLane[];
  socialFriendsLaunchEnabled: boolean;
}) {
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
      <DiscoveryIntentChoices surface="landing" />
      <div id="drink-finder" className="lpDrinkFinderTarget">
        <DesktopPourHero lanes={pourLanes} socialFriendsLaunchEnabled={socialFriendsLaunchEnabled} />
      </div>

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
        />
      </div>
    </>
  );
}
