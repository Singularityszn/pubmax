"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import ThemeToggle from "@/components/ThemeToggle";
import SignInButton from "@/components/auth/SignInButton";
import { PalNavButton } from "@/components/nav/PalNavButton";
import { PRIMARY_NAV_ITEMS, primaryNavLabel } from "@/components/nav/navigationModel";
import { SiteNavInboxControls } from "@/components/nav/SiteNav";
import { socialSurfaceName } from "@/lib/socialLaunch";
import { useNowHref } from "@/lib/useNowHref";
import { trackEvent } from "@/lib/analytics";
import {
  countPourPubs,
  snapPourBudget,
  POUR_LANES,
  POUR_MIN_PENCE,
  type PourLane,
  type PourLaneId,
} from "@/lib/landingPourData";
import { formatPence } from "@/lib/formatGbp";
import { HOME_HEADING } from "@/lib/siteProductCopy";
import { clamp } from "@/lib/mathClamp";
import { BUBBLE_COUNT, CX, ICE_SPECS, LUMP_INDICES, N_WAVE, usePourVesselEngine, VESSEL_SPECS } from "@/lib/pourVesselEngine";
import type { LandingNight } from "@/lib/landingNight";
import { buildPourMapHref } from "@/lib/landingPourLinks";
import { laneLimit, pickLandingDrink, readBudget, setLandingFilters, useLandingFilters } from "./useLandingFilters";
import LandingNightMap from "./LandingNightMap";
import LandingSearch from "./LandingSearch";
import "./desktopPourHero.css";
import "./desktopPourResponsive.css";
const DEFAULT_LANE = POUR_LANES[0]!;
/** With so few pubs, the map may open where none of them is. The link then opens the cheapest one. */
const FEW_PUBS = 10;
// No emoji shows a stout, so Guinness is drawn.
const STOUT = (
  <svg viewBox="0 0 24 24" width="1em" height="1em">
    <path d="M6 3h12l-1.2 18H7.2z" fill="#241512" />
    <path d="M6 3h12l-.35 5H6.35z" fill="#f6ead9" />
  </svg>
);
const DRINK_PICTURES: Record<PourLaneId, ReactNode> = {
  beer: "🍺",
  guinness: STOUT,
  cider: "🍏",
  wine: "🍷",
  prosecco: "🥂",
  cocktail: "🍸",
  gin: "🍋",
  af: <b>0%</b>,
  soft: "🥤",
  coffee: "☕️",
};
/* Fallback SSR pint silhouette so first paint is crisp before SVG sampling runs on mount */
const SSR_PINT_OUT =
  "M628,292 C622,326 617,348 619,368 C621,388 629,398 633,418 L658,794 Q660,812 676,812 L824,812 Q840,812 842,794 L867,418 C871,398 879,388 881,368 C883,348 878,326 872,292";
const SSR_PINT_CAV =
  "M635,292 C629,326 624,348 626,368 C628,388 636,398 640,418 L664,780 Q665,790 674,790 L826,790 Q835,790 836,780 L860,418 C864,398 872,388 874,368 C876,348 871,326 865,292 Z";
const SSR_LIQ = "M595,556 L905,556 L905,820 L595,820 Z";
const SSR_HEAD = "M595,556 L905,556 L905,582 L595,582 Z";

/** How full the glass is at a budget. The ends stay inside the glass, and `penceAt` reads the same scale back. */
const levelFor = (pence: number, topPence: number) => 0.04 + 0.94 * clamp((pence - POUR_MIN_PENCE) / (topPence - POUR_MIN_PENCE), 0, 1);
const penceAt = (level: number, topPence: number) => POUR_MIN_PENCE + clamp((level - 0.04) / 0.94, 0, 1) * (topPence - POUR_MIN_PENCE);

export default function DesktopPourHero({
  lanes = POUR_LANES,
  night,
  socialFriendsLaunchEnabled,
}: {
  lanes?: readonly PourLane[];
  night?: LandingNight | null;
  socialFriendsLaunchEnabled: boolean;
}) {
  const pathname = usePathname() || "/";
  const nowHref = useNowHref();
  const activeLanes = lanes.length > 0 ? lanes : POUR_LANES;
  const filters = useLandingFilters();
  const laneId = filters.get("drink") ?? "beer";
  const savedBudget = readBudget(filters, activeLanes) ?? 500;
  const lastDrag = useRef<number | null>(null);
  const [dragBudget, setDragBudget] = useState<number | null>(null);
  function setBudgetPence(price: number) {
    setLandingFilters(price === savedBudget ? {} : { maxPence: String(price) }, "adjust");
  }
  const raised = useRef(false);
  const [pouring, setPouring] = useState(false);
  const laneIndex = useMemo(
    () => Math.max(0, activeLanes.findIndex((l) => l.id === laneId)),
    [activeLanes, laneId],
  );
  const lane = activeLanes[laneIndex] ?? activeLanes[0] ?? DEFAULT_LANE;
  const vesselIndex = Math.max(0, VESSEL_SPECS.findIndex((spec) => spec.id === lane.id));
  const rulerMaxPence = laneLimit(lane);
  const settledPence = Math.min(savedBudget, rulerMaxPence);
  const budgetPence = dragBudget ?? settledPence;
  const targetFrac = levelFor(budgetPence, rulerMaxPence);
  const matchingCount = countPourPubs(lane.priceHistogram, budgetPence);
  const nextRow = useMemo(
    () => lane.rows.find((r) => r.pricePence > budgetPence) ?? null,
    [lane.rows, budgetPence],
  );
  const rulerTicks = useMemo(() => {
    const step = rulerMaxPence <= 900 ? 100 : 200;
    const ticks: number[] = [];
    for (let p = POUR_MIN_PENCE; p <= rulerMaxPence; p += step) ticks.push(p);
    return ticks;
  }, [rulerMaxPence]);
  const { svgRef, tmpPathRef, ggRef, gfillRef, goutRef, cavPRef, liqRef, headRef, surfRef, shineRef, g0Ref, g1Ref, streamRef, lvlLineRef, knobRef, knobBadgeTextRef, coffeeUnderRef, strawRef, pickRef, limeRef, steamRef, iceGroupRef, lumpsGroupRef, bubsGroupRef, engineRef, wakeRef } = usePourVesselEngine(vesselIndex, budgetPence, rulerMaxPence, targetFrac);
  useEffect(() => {
    function cancelEdits() {
      lastDrag.current = null;
      engineRef.current.dragging = false;
      setDragBudget(null);
      setPouring(false);
    }
    window.addEventListener("popstate", cancelEdits);
    return () => window.removeEventListener("popstate", cancelEdits);
  }, [engineRef]);
  const updateBudgetFromClientY = useCallback(
    (clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      const svgY = 110 + ((clientY - rect.top) / rect.height) * 790;
      const E = engineRef.current;
      const rawFrac = (E.yBot - svgY) / Math.max(80, E.yBot - E.yTop);
      const snapped = snapPourBudget(penceAt((rawFrac - 0.05) / 0.95, rulerMaxPence));
      lastDrag.current = clamp(snapped, POUR_MIN_PENCE, rulerMaxPence);
      setDragBudget(lastDrag.current);
    },
    [rulerMaxPence, engineRef, svgRef],
  );
  const handleStagePointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0 || !event.isPrimary) return;
    knobRef.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    engineRef.current.dragging = true;
    setPouring(true);
    updateBudgetFromClientY(event.clientY);
  };
  const handleStagePointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg || !event.isPrimary) return;
    const rect = svg.getBoundingClientRect();
    const nx = clamp((event.clientX - rect.left) / rect.width, 0, 1);
    const E = engineRef.current;
    wakeRef.current();
    E.rotT = clamp((nx - 0.5) * (E.dragging ? 10 : 4.2), -6, 6);
    if (E.dragging) {
      updateBudgetFromClientY(event.clientY);
      const idx = Math.floor(nx * (N_WAVE - 1));
      E.v[idx] = (E.v[idx] ?? 0) + clamp(event.movementX * 3.2, -55, 55);
      return;
    }
    const idx = Math.floor(nx * (N_WAVE - 1));
    E.v[idx] = (E.v[idx] ?? 0) + clamp((event.movementY + event.movementX * 0.4) * 3.5, -48, 48);
  };
  const handleStagePointerUp = () => {
    engineRef.current.dragging = false;
    engineRef.current.rotT = 0;
    wakeRef.current();
    if (lastDrag.current !== null) setBudgetPence(lastDrag.current);
    lastDrag.current = null;
    setDragBudget(null);
    setPouring(false);
  };
  const handleStagePointerLeave = () => {
    if (!engineRef.current.dragging) {
      engineRef.current.rotT = 0;
      wakeRef.current();
    }
  };
  const handleKnobKeyDown = (event: React.KeyboardEvent<SVGGElement>) => {
    let next = budgetPence;
    if (event.key === "ArrowUp" || event.key === "ArrowRight") next += 10;
    else if (event.key === "ArrowDown" || event.key === "ArrowLeft") next -= 10;
    else if (event.key === "PageUp") next += 50;
    else if (event.key === "PageDown") next -= 50;
    else if (event.key === "Home") next = POUR_MIN_PENCE;
    else if (event.key === "End") next = rulerMaxPence;
    else return;
    event.preventDefault();
    setBudgetPence(clamp(next, POUR_MIN_PENCE, rulerMaxPence));
  };
  const mapHref = buildPourMapHref(lane.id, budgetPence, matchingCount <= FEW_PUBS && matchingCount > 0 ? lane.rows[0]?.venueId : undefined);
  const activeSpec = VESSEL_SPECS[vesselIndex] ?? VESSEL_SPECS[0]!;
  return (
    <section className="dpHero" aria-labelledby="dp-hero-title">
      <header className="dpTopBar">
        <Link href="/" prefetch={false} className="dpWordmark" aria-label="PUBMAXX home">
          PUBMAXX
        </Link>
        <div className="dpNavGroup">
          <nav className="dpNavPill" aria-label="Primary">
            {PRIMARY_NAV_ITEMS.map((item) => (
              <Link<string> key={item.key} href={item.key === "now" ? nowHref : item.href} prefetch={false}
                onClick={item.key === "map" ? () => trackEvent("landing_cta_clicked", { target: "map" }) : undefined}>
                {primaryNavLabel(item, socialSurfaceName(socialFriendsLaunchEnabled))}
              </Link>
            ))}
          </nav>
          <div className="dpInboxActions">
            <SiteNavInboxControls desktopOnly />
          </div>
          <ThemeToggle />
          <PalNavButton pathname={pathname} />
          <SignInButton compact />
        </div>
      </header>
      <div className="dpGrid">
        <div className="dpLeft">
          {/* The phone hero carries the same h1. CSS shows one of the two at any width. */}
          <h1 id="dp-hero-title" className="dpTitle">{HOME_HEADING}</h1>
          <LandingSearch lanes={activeLanes} />
          <div className="dpDrinkTabs" role="group" aria-label="Choose a drink">
            {activeLanes.map((item) => {
              const active = item.id === lane.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  className={active ? "dpDrinkTab pressable isSelected" : "dpDrinkTab pressable"}
                  onClick={active ? undefined : () => pickLandingDrink(item, activeLanes)}
                >
                  <span className="dpDrinkPicture" aria-hidden="true">{DRINK_PICTURES[item.id]}</span>
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
        <div className="dpCenter">
          <div className="dpStage">
          <svg
            ref={svgRef}
            className={pouring ? "dpArchSvg isPouring" : "dpArchSvg"}
            viewBox="510 110 480 790"
            role="group"
            aria-label={`${lane.label} budget glass set to ${formatPence(budgetPence)}`}
            // The browser would take the focus back from the knob.
            onMouseDown={(event) => event.preventDefault()}
            onPointerDown={handleStagePointerDown}
            onPointerMove={handleStagePointerMove}
            onPointerUp={handleStagePointerUp}
            onPointerCancel={handleStagePointerUp}
            onLostPointerCapture={handleStagePointerUp}
            onPointerLeave={handleStagePointerLeave}
          >
            <defs>
              <clipPath id="dp-cav">
                <path ref={cavPRef} d={SSR_PINT_CAV} />
              </clipPath>
              <linearGradient id="dp-liq-grad" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="330" y2="790">
                <stop ref={g0Ref} offset="0" stopColor="#078673" />
                <stop ref={g1Ref} offset="1" stopColor="#0b2e28" />
              </linearGradient>
            </defs>
            <path d="M520,894V346A230,230 0 0 1 980,346V894Z" fill="#F0DCCB" />
            <path d="M738,116V144a12,12 0 0 0 24,0V116Z" fill="#0B2E28" />
            <path ref={tmpPathRef} fill="none" stroke="none" />
            <line
              x1="576"
              x2="576"
              y1={activeSpec.top}
              y2={activeSpec.bot}
              stroke="#0B2E28"
              strokeOpacity="0.22"
              strokeWidth="2"
            />
            <g aria-hidden="true">
              {rulerTicks.map((tick) => {
                const y = activeSpec.bot - (0.05 + 0.95 * levelFor(tick, rulerMaxPence)) * (activeSpec.bot - activeSpec.top);
                const lit = tick <= budgetPence;
                return (
                  <g key={tick} transform={`translate(0 ${y.toFixed(1)})`}>
                    <line
                      x1="564"
                      x2="578"
                      y1="0"
                      y2="0"
                      stroke={lit ? "#078673" : "#0B2E28"}
                      strokeOpacity={lit ? 0.9 : 0.32}
                      strokeWidth="2.2"
                    />
                    <text
                      x="558"
                      y="4"
                      textAnchor="end"
                      className={lit ? "dpTickText isLit" : "dpTickText"}
                    >
                      £{(tick / 100).toFixed(0)}
                    </text>
                  </g>
                );
              })}
            </g>
            <line
              ref={lvlLineRef}
              x1="588"
              x2="948"
              y1="556"
              y2="556"
              stroke="#0B2E28"
              strokeOpacity="0.32"
              strokeWidth="1.6"
              strokeDasharray="4 6"
            />
            <g ref={ggRef}>
              <g ref={coffeeUnderRef} opacity="0">
                <path
                  d="M585,792H915Q900,810 860,810H640Q600,810 585,792Z"
                  fill="#FFFFFF"
                  stroke="#0B2E28"
                  strokeWidth="4"
                  strokeLinejoin="round"
                />
                <path d="M877,578C928,572 930,684 869,694" fill="none" stroke="#0B2E28" strokeWidth="20" />
                <path d="M877,578C928,572 930,684 869,694" fill="none" stroke="#F8EFE8" strokeWidth="10" />
              </g>
              <path ref={gfillRef} d={SSR_PINT_CAV} fill="#FFFFFF" fillOpacity="0.64" />
              <g clipPath="url(#dp-cav)">
                <path ref={liqRef} d={SSR_LIQ} fill="url(#dp-liq-grad)" />
                <g ref={bubsGroupRef}>
                  {Array.from({ length: BUBBLE_COUNT }).map((_, i) => (
                    <circle key={i} cx={CX} cy={650} r={2.5} fill="#FFFFFF" fillOpacity="0" />
                  ))}
                </g>
                <g ref={iceGroupRef} opacity="0">
                  {ICE_SPECS.map((_, i) => (
                    <g key={i}>
                      <rect
                        x="-23"
                        y="-23"
                        width="46"
                        height="46"
                        rx="9"
                        fill="#FFFFFF"
                        fillOpacity="0.92"
                        stroke="#0B2E28"
                        strokeWidth="3.5"
                      />
                    </g>
                  ))}
                </g>
                <path ref={headRef} d={SSR_HEAD} fill="#FFFFFF" />
                <g ref={lumpsGroupRef}>
                  {LUMP_INDICES.map((_, i) => (
                    <circle key={i} cx={CX} cy={556} r={10 + ((i * 5) % 3) * 2.5} fill="#FFFFFF" />
                  ))}
                </g>
                <path ref={surfRef} fill="none" stroke="#F0DCCB" strokeWidth="3" />
                <path
                  ref={shineRef}
                  d="M684,360 L694,760"
                  fill="none"
                  stroke="#FFFFFF"
                  strokeOpacity="0.7"
                  strokeWidth="6"
                  strokeLinecap="round"
                />
              </g>
              <g ref={strawRef} opacity="0">
                <path d="M784,768L826,234" stroke="#0B2E28" strokeWidth="15" strokeLinecap="round" />
                <path d="M784,768L826,234" stroke="#EC5677" strokeWidth="8" strokeLinecap="round" />
              </g>
              <g ref={pickRef} opacity="0">
                <path d="M710,505L890,360" stroke="#0B2E28" strokeWidth="4" strokeLinecap="round" />
                <circle cx="786" cy="444" r="15" fill="#078673" stroke="#0B2E28" strokeWidth="3.5" />
                <circle cx="791" cy="440" r="5" fill="#EC5677" />
                <circle cx="890" cy="360" r="7.5" fill="#EC5677" stroke="#0B2E28" strokeWidth="3" />
              </g>
              <path
                ref={goutRef}
                d={SSR_PINT_OUT}
                fill="none"
                stroke="#0B2E28"
                strokeWidth="5"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              <g ref={limeRef} opacity="0">
                <circle cx="664" cy="302" r="33" fill="#078673" stroke="#0B2E28" strokeWidth="4" />
                <circle cx="664" cy="302" r="23" fill="#F0DCCB" />
                <path
                  d="M664,279V325M644,290.5L684,313.5M644,313.5L684,290.5"
                  stroke="#078673"
                  strokeWidth="3"
                />
              </g>
              <g ref={steamRef} opacity="0" fill="none" stroke="#0B2E28" strokeOpacity="0.34" strokeWidth="5" strokeLinecap="round">
                <path />
                <path />
                <path />
              </g>
            </g>
            <rect
              ref={streamRef}
              x="744"
              y="144"
              width="0"
              height="0"
              rx="4"
              stroke="#0B2E28"
              strokeWidth="2"
              style={{ opacity: 0 }}
            />
            <g
              ref={knobRef}
              transform="translate(0 556)"
              className="dpSliderKnob"
              role="slider"
              aria-orientation="vertical"
              tabIndex={0}
              aria-label={`Drink budget for ${lane.label}`}
              aria-valuemin={POUR_MIN_PENCE / 100}
              aria-valuemax={rulerMaxPence / 100}
              aria-valuenow={Number((budgetPence / 100).toFixed(2))}
              aria-valuetext={`${formatPence(budgetPence)} for ${lane.one}`}
              onKeyDown={handleKnobKeyDown}
            >
              <circle cx="576" cy="0" r="22" fill="#EC5677" fillOpacity="0.22" />
              <circle cx="576" cy="0" r="15" fill="#EC5677" stroke="#0B2E28" strokeWidth="2.8" />
              <path d="M576,-8V8M571,-4L576,-9L581,-4M571,4L576,9L581,4" fill="none" stroke="#0B2E28" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
              <rect x="874" y="-15" width="76" height="30" rx="15" fill="#0B2E28" />
              <text
                ref={knobBadgeTextRef}
                x="912"
                y="5"
                textAnchor="middle"
                fill="#FFFFFF"
                className="dpKnobPriceText"
              >
                {formatPence(budgetPence)}
              </text>
            </g>
          </svg>
          {matchingCount > 0 || !nextRow ? (
            <Link<string>
              href={mapHref}
              prefetch={false}
              className="dpShowPubs pressable"
              ref={(link: HTMLAnchorElement | null) => {
                // Raising the budget swaps the button for this link, so the keyboard stays where it was.
                if (link && raised.current) link.focus();
                if (link) raised.current = false;
              }}
              onClick={() => trackEvent("landing_cta_clicked", { target: "map" })}
            >
              {matchingCount > 0
                ? `Show ${matchingCount.toLocaleString("en-GB")} London ${matchingCount === 1 ? "pub" : "pubs"}`
                : "Open the map"}
            </Link>
          ) : (
            <button type="button" className="dpShowPubs pressable" onClick={() => { raised.current = true; setBudgetPence(Math.ceil(nextRow.pricePence / 10) * 10); }}>
              {lane.label} from {formatPence(nextRow.pricePence)}
            </button>
          )}
          </div>
          <p className="sr-only" role="status">{countPourPubs(lane.priceHistogram, settledPence).toLocaleString("en-GB")} pubs up to {formatPence(settledPence)}</p>
        </div>
        <aside className="dpNight" aria-label="A night out">
          {night ? <LandingNightMap night={night} /> : null}
          <Link prefetch={false} href="/plan" className="dpPlan pressable"
            onClick={() => trackEvent("landing_cta_clicked", { target: "plan" })}>
            Plan a night with friends
          </Link>
        </aside>
      </div>
      <div className="dpAwning" aria-hidden="true" />
    </section>
  );
}
