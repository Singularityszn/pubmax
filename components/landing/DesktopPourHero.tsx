"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Check, Minus, Plus, X } from "lucide-react";
import ThemeToggle from "@/components/ThemeToggle";
import PourPrice from "./PourPrice";
import UkPriceTotalsLine from "@/components/UkPriceTotalsLine";
import { ICON_SIZE } from "@/lib/iconScale";
import { Button } from "@/components/ui/button";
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
  straightLineForStops,
  POUR_LANES,
  POUR_MIN_PENCE,
  pickPourPreview,
  type PourDrinkRow,
  type PourLane,
  type PourLaneId,
} from "@/lib/landingPourData";
import { formatPence } from "@/lib/formatGbp";
import { fairPintArrivalPence, validFairPint } from "@/lib/fairPint";
import { clamp } from "@/lib/mathClamp";
import { BUBBLE_COUNT, CX, ICE_SPECS, LUMP_INDICES, N_WAVE, usePourVesselEngine, VESSEL_SPECS } from "@/lib/pourVesselEngine";
import type { UkPriceTotals } from "@/lib/ukPriceTotals.server";
import { venueMapUrl } from "@/lib/venueMapUrl";
import { buildPourMapHref, buildPourPlanHref, pourPlanStopsForLaneChange } from "@/lib/landingPourLinks";
import MovingText from "@/components/motion/MovingText";
import { laneLimit, readBudget, setLandingFilters, useLandingFilters } from "./useLandingFilters";
import PourRightFlipCard from "./PourRightFlipCard";
import "./desktopPourHero.css";
import "./desktopPourResponsive.css";
const DEFAULT_LANE = POUR_LANES[0]!;
/* Fallback SSR pint silhouette so first paint is crisp before SVG sampling runs on mount */
const SSR_PINT_OUT =
  "M628,292 C622,326 617,348 619,368 C621,388 629,398 633,418 L658,794 Q660,812 676,812 L824,812 Q840,812 842,794 L867,418 C871,398 879,388 881,368 C883,348 878,326 872,292";
const SSR_PINT_CAV =
  "M635,292 C629,326 624,348 626,368 C628,388 636,398 640,418 L664,780 Q665,790 674,790 L826,790 Q835,790 836,780 L860,418 C864,398 872,388 874,368 C876,348 871,326 865,292 Z";
const SSR_LIQ = "M595,556 L905,556 L905,820 L595,820 Z";
const SSR_HEAD = "M595,556 L905,556 L905,582 L595,582 Z";
export default function DesktopPourHero({
  lanes = POUR_LANES,
  priceTotals,
  socialFriendsLaunchEnabled,
}: {
  lanes?: readonly PourLane[];
  priceTotals?: UkPriceTotals | null;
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
  const budgetPence = dragBudget ?? savedBudget;
  function setBudgetPence(price: number, mode: "push" | "adjust" = "push") {
    setLandingFilters(price === savedBudget ? {} : { maxPence: String(price) }, mode);
  }
  const [budgetInput, setBudgetInput] = useState<string | null>(null);

  const [pouring, setPouring] = useState(false);
  const laneIndex = useMemo(
    () => Math.max(0, activeLanes.findIndex((l) => l.id === laneId)),
    [activeLanes, laneId],
  );
  const lane = activeLanes[laneIndex] ?? activeLanes[0] ?? DEFAULT_LANE;
  const [plan, setPlan] = useState<{ lane: PourLaneId; stops: PourDrinkRow[] }>({ lane: lane.id, stops: [] });
  const crawlStops = pourPlanStopsForLaneChange(plan.stops, plan.lane, lane.id);
  if (plan.lane !== lane.id) setPlan({ lane: lane.id, stops: crawlStops });
  const rulerMaxPence = Math.max(laneLimit(lane), Math.ceil(budgetPence / 100) * 100);
  const targetFrac = clamp(
    (budgetPence - POUR_MIN_PENCE) / Math.max(100, rulerMaxPence - POUR_MIN_PENCE),
    0.04,
    0.98,
  );
  const matchingRows = useMemo(
    () => lane.rows.filter((r) => r.pricePence <= budgetPence),
    [lane.rows, budgetPence],
  );
  const matchingCount = countPourPubs(lane.priceHistogram, budgetPence);
  const totalCount = countPourPubs(lane.priceHistogram, Infinity);
  const nextRow = useMemo(
    () => lane.rows.find((r) => r.pricePence > budgetPence) ?? null,
    [lane.rows, budgetPence],
  );
  const litBoroughs = useMemo(
    () => new Set(Object.entries(lane.boroughMinPence).filter(([, price]) => price <= budgetPence).map(([borough]) => borough)),
    [lane.boroughMinPence, budgetPence],
  );
  const allLaneBoroughs = useMemo(
    () => new Set(Object.keys(lane.boroughMinPence)),
    [lane.boroughMinPence],
  );
  const displayRows = useMemo(
    () => pickPourPreview(matchingRows),
    [matchingRows],
  );
  const rulerTicks = useMemo(() => {
    const step = rulerMaxPence <= 600 ? 100 : rulerMaxPence <= 900 ? 100 : 200;
    const ticks: number[] = [];
    for (let p = POUR_MIN_PENCE; p <= rulerMaxPence; p += step) ticks.push(p);
    if (ticks[ticks.length - 1] !== rulerMaxPence) ticks.push(rulerMaxPence);
    return ticks;
  }, [rulerMaxPence]);
  const { svgRef, tmpPathRef, ggRef, gfillRef, goutRef, cavPRef, liqRef, headRef, surfRef, shineRef, g0Ref, g1Ref, streamRef, lvlLineRef, knobRef, knobBadgeTextRef, coffeeUnderRef, strawRef, pickRef, limeRef, steamRef, iceGroupRef, lumpsGroupRef, bubsGroupRef, engineRef, wakeRef } = usePourVesselEngine(laneIndex, budgetPence, rulerMaxPence, targetFrac);
  useEffect(() => {
    function cancelEdits() {
      setBudgetInput(null);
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
      const frac = clamp((rawFrac - 0.05) / 0.95, 0, 1);
      const rawPence = POUR_MIN_PENCE + frac * (rulerMaxPence - POUR_MIN_PENCE);
      const snapped = snapPourBudget(rawPence);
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
  const commitBudget = (value: string | null) => {
    if (value === null) return;
    const amount = Number(value);
    if (value.trim() && Number.isFinite(amount)) {
      setBudgetPence(clamp(snapPourBudget(Math.round(amount * 100)), POUR_MIN_PENCE, rulerMaxPence));
    }
    setBudgetInput(null);
  };
  const stepBudget = (delta: number) => {
    setBudgetPence(clamp(budgetPence + delta, POUR_MIN_PENCE, rulerMaxPence), "adjust");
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
    const mode = event.key.startsWith("Arrow") ? "adjust" : "push";
    setBudgetPence(clamp(next, POUR_MIN_PENCE, rulerMaxPence), mode);
  };
  const toggleCrawlStop = (item: PourDrinkRow) => {
    setPlan({
      lane: lane.id,
      stops: crawlStops.some(stop => stop.id === item.id)
        ? crawlStops.filter(stop => stop.id !== item.id)
        : [...crawlStops, item],
    });
  };
  const crawlTotalPence = crawlStops.reduce((sum, s) => sum + s.pricePence, 0);
  const lastStop = crawlStops.at(-1);
  const mapHref = buildPourMapHref(lane.id, budgetPence, matchingRows[0]?.venueId);
  const mapPence = lane.id === "beer"
    ? fairPintArrivalPence(mapHref.split("?")[1] ?? "", validFairPint)
    : budgetPence;
  const planHref = buildPourPlanHref(crawlStops, lane.id, budgetPence);
  const activeSpec = VESSEL_SPECS[laneIndex] ?? VESSEL_SPECS[0]!;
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
          {/* The page's one h1 is the phone hero's, which names what the page is for. */}
          <h2 id="dp-hero-title" className="dpTitle">
            Pour your budget.
          </h2>
          <div className="dpDrinkTabs" role="group" aria-label="Choose a drink">
            {activeLanes.map((item) => {
              const active = item.id === lane.id;
              const matchCount = countPourPubs(item.priceHistogram, budgetPence);
              const minPence = item.rows[0]?.pricePence ?? 0;
              const sub =
                matchCount > 0
                  ? `${matchCount} ${matchCount === 1 ? "pub" : "pubs"}`
                  : item.rows.length ? `from ${formatPence(minPence)}` : "No prices yet";
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  className={active ? "dpDrinkTab isSelected" : "dpDrinkTab"}
                  onClick={() => setLandingFilters(active ? {} : { drink: item.id === "beer" ? null : item.id })}
                >
                  <span className="dpDrinkTabLabel">{item.label}</span>
                  <span className="dpDrinkTabSub">{sub}</span>
                </button>
              );
            })}
          </div>
          <div className="dpBudgetBlock">
            <div className="dpBudgetControls">
              <label className="dpBudgetFigure">
                <span aria-hidden="true">£</span>
                <span className="dpBudgetRoll" aria-hidden="true" hidden={budgetInput !== null}>
                  <MovingText mode="roll" still={pouring}>{(budgetPence / 100).toFixed(2)}</MovingText>
                </span>
                <input
                  data-rolled={budgetInput === null || undefined}
                  aria-label="Drink budget in pounds"
                  type="number"
                  min={POUR_MIN_PENCE / 100}
                  max={rulerMaxPence / 100}
                  step="0.10"
                  value={budgetInput ?? (budgetPence / 100).toFixed(2)}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => setBudgetInput(event.target.value)}
                  onBlur={() => commitBudget(budgetInput)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") commitBudget(event.currentTarget.value);
                    if (event.key === "Escape") setBudgetInput(null);
                  }}
                />
              </label>
              <div className="dpBudgetSteps">
                <Button type="button" variant="secondary" shape="pill" size="icon"
                  aria-label="Lower budget by 10p" disabled={budgetPence <= POUR_MIN_PENCE}
                  onClick={() => stepBudget(-10)}>
                  <Minus size={ICON_SIZE.control} aria-hidden="true" />
                </Button>
                <Button type="button" variant="secondary" shape="pill" size="icon"
                  aria-label="Raise budget by 10p" disabled={budgetPence >= rulerMaxPence}
                  onClick={() => stepBudget(10)}>
                  <Plus size={ICON_SIZE.control} aria-hidden="true" />
                </Button>
              </div>
            </div>
            <p className="dpBudgetAnswer" aria-live="polite" aria-atomic="true">
              {matchingCount > 0 ? (
                <>
                  <strong>
                    <MovingText mode="roll" still={pouring}>{matchingCount.toLocaleString("en-GB")}</MovingText> London {matchingCount === 1 ? "pub" : "pubs"} at {formatPence(budgetPence)} or less
                  </strong>{" "}
                  Latest listed {lane.noun} price at {totalCount === 1 ? "one pub" : `each of ${totalCount.toLocaleString("en-GB")} pubs`} checked in the past 12 months.
                </>
              ) : (
                <>
                  {lane.rows.length ? `No ${lane.noun} at ${formatPence(budgetPence)} among listed pubs.` : `No ${lane.label.toLowerCase()} prices listed yet.`}{" "}
                  {nextRow ? `Next starts at ${formatPence(nextRow.pricePence)}.` : ""}
                </>
              )}
            </p>
          </div>
          <div className="dpCtas">
            <Link<string>
              href={mapHref}
              prefetch={false}
              className="dpCtaPrimary pressable"
              aria-describedby={mapPence !== budgetPence ? "pour-map-limit" : undefined}
              onClick={() => trackEvent("landing_cta_clicked", { target: "map" })}
            >
              Open the map <ArrowRight size={ICON_SIZE.inline} aria-hidden="true" />
            </Link>
            <Link<string>
              href={planHref}
              prefetch={false}
              className="dpCtaSecondary pressable"
              onClick={() => trackEvent("landing_cta_clicked", { target: "plan" })}
            >
              {lastStop ? `Open Plan (${crawlStops.length})` : "Plan a night"}
            </Link>
          </div>
          <PourHandoffNotes stops={crawlStops} budgetPence={budgetPence} mapPence={mapPence} />
          {priceTotals && (
            <details className="lpCoverage">
              <summary>UK price coverage</summary>
              <UkPriceTotalsLine totals={priceTotals} className="dpPriceTotals" />
            </details>
          )}
        </div>
        <div className="dpCenter">
          <svg
            ref={svgRef}
            className={pouring ? "dpArchSvg isPouring" : "dpArchSvg"}
            viewBox="510 110 480 790"
            role="group"
            aria-label={`Interactive ${lane.label} glass poured to ${formatPence(budgetPence)}`}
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
            <rect x="520" y="818" width="460" height="76" rx="14" fill="#0B2E28" />
            <text
              x="750"
              y="862"
              textAnchor="middle"
              fill="#F0DCCB"
              className="dpPlinthCaption"
            >
              DRAG TO POUR · ↑ ↓ TO ADJUST
            </text>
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
                const frac = clamp((tick - POUR_MIN_PENCE) / Math.max(100, rulerMaxPence - POUR_MIN_PENCE), 0, 1);
                const y = activeSpec.bot - (0.05 + 0.95 * frac) * (activeSpec.bot - activeSpec.top);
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
                  d="M585,806H915Q900,824 860,824H640Q600,824 585,806Z"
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
              <path d="M570,-4.5h12M570,0h12M570,4.5h12" stroke="#0B2E28" strokeWidth="2" strokeLinecap="round" />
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
        </div>
        <aside className="dpRightPanel" aria-label="Where in London and matching drinks">
          <PourRightFlipCard
            lane={lane}
            budgetPence={budgetPence}
            matchingRows={matchingRows}
            litBoroughs={litBoroughs}
            allLaneBoroughs={allLaneBoroughs}
          />
          <div className="dpPanelSection dpDrinksListWrap">
            <div className="dpPanelHead">
              <span className="dpPanelKicker">
                {lastStop?.point && displayRows.some((row) => row.point && !crawlStops.some((stop) => stop.id === row.id))
                  ? `Straight line from stop ${crawlStops.length}`
                  : `What ${formatPence(budgetPence)} gets you`}
              </span>
              <span className="dpPanelSub">{lane.label}</span>
            </div>
            <ul className="dpRowList">
              {displayRows.map((item) => {
                const stopIndex = crawlStops.findIndex((s) => s.id === item.id);
                const added = stopIndex !== -1;
                const context = added ? `Stop ${stopIndex + 1}` : lastStop ? straightLineForStops([lastStop, item]) : null;
                return (
                  <li key={item.id} className="dpPubRow">
                    <div className="dpRowCopy">
                      <strong><Link<string> href={lane.id === "beer" ? venueMapUrl(item.venueId) : buildPourMapHref(lane.id, budgetPence, item.venueId)} prefetch={false}>{item.pub}</Link></strong>
                      <span>{item.drink} · {item.borough}</span>
                    </div>
                    <span className="dpRowPrice">
                      <PourPrice row={item} lane={lane.id} />
                      {context ? <small>{context}</small> : null}
                    </span>
                    <button
                      type="button"
                      className={added ? "dpAddBtn isAdded" : "dpAddBtn"}
                      aria-pressed={added}
                      aria-label={added ? `Remove ${item.pub} from crawl` : `Add ${item.pub} to crawl`}
                      title={added ? `Remove ${item.pub} from your plan` : `Add ${item.pub} to your plan`}
                      onClick={() => toggleCrawlStop(item)}
                    >
                      {added ? <Check size={ICON_SIZE.control} aria-hidden="true" /> : <Plus size={ICON_SIZE.control} aria-hidden="true" />}
                    </button>
                  </li>
                );
              })}
            </ul>
            {matchingCount > displayRows.length ? (
              <Link<string> href={mapHref} prefetch={false} className="dpMoreMap" aria-describedby={mapPence !== budgetPence ? "pour-map-limit" : undefined} onClick={() => trackEvent("landing_cta_clicked", { target: "map" })}>
                {lane.id === "beer" && mapPence === budgetPence
                  ? `${matchingCount - displayRows.length} more on the map`
                  : "See the map"} →
              </Link>
            ) : null}
            {nextRow ? (
              <div className="dpNextRow" aria-label={`Next threshold ${formatPence(nextRow.pricePence)}`}>
                <span className="dpNextTag">Over budget</span>
                <div className="dpRowCopy">
                  <strong>{nextRow.pub}</strong>
                  <span>{nextRow.drink} · {nextRow.borough}</span>
                </div>
                <PourPrice row={nextRow} lane={lane.id} />
              </div>
            ) : null}
          </div>
          <div className="dpCrawlTray" aria-live="polite">
            {crawlStops.length > 0 && (
              <>
                <div className="dpCrawlTop">
                  <strong>
                    {crawlStops.length} {crawlStops.length === 1 ? "stop" : "stops"} · Total{" "}
                    {formatPence(crawlTotalPence)}
                  </strong>
                  <Link<string> href={planHref} prefetch={false} className="dpCrawlGo pressable">
                    Open Plan →
                  </Link>
                </div>
                <div className="dpCrawlChips">
                  {crawlStops.map((stop, index) => {
                    const previous = crawlStops[index - 1];
                    const leg = previous && straightLineForStops([previous, stop]);
                    const label = leg ? `${stop.pub} · ${leg} from stop ${index}` : stop.pub;
                    return (
                      <button
                        key={stop.id}
                        type="button"
                        className="dpCrawlChip"
                        onClick={() => toggleCrawlStop(stop)}
                        aria-label={`Remove stop ${index + 1}. ${label}`}
                        title={`Remove ${stop.pub} from your plan`}
                      >
                        <span>{index + 1}. {label}</span>
                        <X size={ICON_SIZE.meta} aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </aside>
      </div>
      <div className="dpAwning" aria-hidden="true" />
    </section>
  );
}

function PourHandoffNotes({ stops, budgetPence, mapPence }: {
  stops: readonly PourDrinkRow[];
  budgetPence: number;
  mapPence: number | null;
}) {
  const lastStop = stops.at(-1);
  const distance = straightLineForStops(stops);
  const overBudget = stops.filter((stop) => stop.pricePence > budgetPence).length;
  return (
    <>
      {mapPence !== budgetPence ? (
        <p id="pour-map-limit" className="dpRouteSummary" role="status">
          {mapPence === null ? "The map opens without a pint limit." : `The map opens with a ${formatPence(mapPence)} pint limit.`}
        </p>
      ) : null}
      <p className="dpRouteSummary" role="status">
        {lastStop ? <>
          {stops.length === 1
            ? `Your first stop is ${lastStop.pub}.`
            : distance
              ? `Straight-line distance between stops is ${distance}.`
              : "Check the distance between stops on the map."}
          {overBudget > 0 ? <strong> {overBudget} {overBudget === 1 ? "stop is" : "stops are"} over budget.</strong> : null}
        </> : null}
      </p>
    </>
  );
}
