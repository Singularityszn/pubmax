"use client";

import Link from "next/link";
import { useLayoutEffect, useRef } from "react";
import { laneLimit, readBudget, setLandingFilters, useLandingFilters } from "./useLandingFilters";

import Screen from "@/components/ui/screen";
import { trackEvent } from "@/lib/analytics";

import type { LandingCtaTarget } from "@/lib/analyticsEvents";
import {
  LANDING_PRIMARY_HREF,
  LANDING_PRIMARY_LABEL,
  LANDING_QUIET_DOORS,
} from "@/lib/landingHero";
import type { LandingNight } from "@/lib/landingNight";
import type { LandingBudget } from "@/lib/landingBudgetPubs";
import { pickPourPreview, POUR_LANES, type PourLane } from "@/lib/landingPourData";
import type { UkPriceTotals } from "@/lib/ukPriceTotals.server";
import { buildPourMapHref } from "@/lib/landingPourLinks";
import DiscoveryIntentChoices from "@/components/discovery/DiscoveryIntentChoices";
import UkPriceTotalsLine from "@/components/UkPriceTotalsLine";

import { formatPence } from "@/lib/formatGbp";
import { HOME_HEADING } from "@/lib/siteProductCopy";
import { RowList, RowListItem } from "@/components/ui/row-list";
import { Button } from "@/components/ui/button";
import { venueMapUrl } from "@/lib/venueMapUrl";
import PourPrice from "./PourPrice";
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
  night,
  socialFriendsLaunchEnabled,
}: {
  pourLanes?: readonly PourLane[];
  priceTotals?: UkPriceTotals | null;
  budgets?: readonly LandingBudget[];
  night?: LandingNight | null;
  socialFriendsLaunchEnabled: boolean;
}) {
  const filters = useLandingFilters();
  const lanes = pourLanes?.length ? pourLanes : POUR_LANES;
  const lane = lanes.find(item => item.id === filters.get("drink")) ?? lanes.find(item => item.id === "beer");
  const asked = readBudget(filters, lanes);
  const picked = asked !== null && lane ? Math.min(asked, laneLimit(lane)) : asked;
  const budget = picked ?? DEFAULT_MAX_PRICE * 100;
  const shared = lane && (lane.id !== "beer" || (picked !== null && !budgets?.some(item => item.maxPrice * 100 === picked)));
  const rows = shared ? lane.rows.filter(item => item.pricePence <= budget) : [];
  const mapHref = shared || picked !== null
    ? buildPourMapHref(lane?.id ?? "beer", budget, lane?.id === "beer" ? undefined : rows[0]?.venueId)
    : LANDING_PRIMARY_HREF;
  const mobile = useRef<HTMLDivElement>(null);
  const restoreWithin = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    function rememberFocus() {
      const group = mobile.current?.querySelector(".lpBudget");
      const active = document.activeElement;
      restoreWithin.current = group?.contains(active)
        ? mobile.current
        : null;
    }
    window.addEventListener("popstate", rememberFocus, true);
    return () => window.removeEventListener("popstate", rememberFocus, true);
  }, []);
  function showBudgets() {
    restoreWithin.current = mobile.current;
    setLandingFilters({ drink: null, maxPence: null });
  }
  useLayoutEffect(() => {
    const root = restoreWithin.current;
    restoreWithin.current = null;
    // Keep the focused pub or control if it survived this history change.
    if (!root || document.activeElement !== document.body) return;
    const selector = shared ? ".lpBudget button" : '.lpBudgetChips [aria-pressed="true"]';
    const target = root.querySelector<HTMLElement>(selector)
      ?? root.querySelector<HTMLElement>("[data-primary-action] a");
    target?.focus();
  }, [shared, budget, lane?.id]);
  function setPicked(price: number) {
    setLandingFilters(picked === price * 100 ? {} : { maxPence: String(price * 100), drink: null });
  }
  const primary = (
    <Link<string>
      prefetch={false}
      href={mapHref}
      onClick={() => trackLandingCta("map")}
    >
      {LANDING_PRIMARY_LABEL}
    </Link>
  );

  return (
    <>
      <DesktopPourHero lanes={pourLanes} night={night} socialFriendsLaunchEnabled={socialFriendsLaunchEnabled} />
      <DiscoveryIntentChoices surface="landing" />

      <div ref={mobile} className="lpMobileHeroFallback">
        <Screen
          className="lpHero"
          title={HOME_HEADING}
          titleId="hero-title"
          answer={shared ? (
            <div className="lpBudget">
              <strong>{lane.label} up to {formatPence(budget)} in London</strong>
              {rows.length ? (
                <RowList label="Pubs in your budget">
                  {pickPourPreview(rows).slice(0, 3).map(row => (
                    <RowListItem key={row.id} title={row.pub} meta={row.drink} href={venueMapUrl(row.venueId)}
                      trailing={<PourPrice row={row} lane={lane.id} />} />
                  ))}
                </RowList>
              ) : <p role="status">No drinks in this budget.</p>}
              <Button variant="ghost" onClick={showBudgets}>
                Show pint budgets
              </Button>
            </div>
          ) : budgets?.length ? (
            <LandingBudgetPubs budgets={budgets} maxPrice={budget / 100} onBudget={setPicked} />
          ) : null}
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
        >
          {priceTotals && (
            <details className="lpCoverage">
              <summary>Where we have prices</summary>
              <UkPriceTotalsLine totals={priceTotals} className="lpPricedPubs" />
            </details>
          )}
        </Screen>
      </div>
    </>
  );
}
