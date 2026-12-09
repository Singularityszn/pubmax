"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";

import Screen from "@/components/ui/screen";
import { trackEvent } from "@/lib/analytics";

import type { LandingCtaTarget } from "@/lib/analyticsEvents";
import {
  LANDING_PRIMARY_HREF,
  LANDING_PRIMARY_LABEL,
  LANDING_QUIET_DOORS,
} from "@/lib/landingHero";
import type { PourLane } from "@/lib/landingPourData";

import DesktopPourHero from "./DesktopPourHero";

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

function serverDesktop() {
  return false;
}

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
  const desktop = useSyncExternalStore(subscribeDesktop, isDesktop, serverDesktop);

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
        />
      </div>
    </>
  );
}
