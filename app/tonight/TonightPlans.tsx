"use client";

import type { Route } from "next";
import Link from "next/link";
import { Clock, MapPin } from "lucide-react";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { usePlanCardDetail } from "@/components/messages/usePlanCardDetail";
import { planInProgress } from "@/lib/planInProgress";
import type { SavedPlanPage } from "@/lib/authorCrawlList";
import { authedFetch } from "@/lib/authedFetch";
import { isPlanId } from "@/lib/planId";
import { discardBody } from "@/lib/responseBody";

type PlanSummary = SavedPlanPage["plans"][number];

const OWN_PLAN_PAGES_MAX = 5;
const INITIAL_VISIBLE_PLANS = 4;

const LONDON_DAY = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", dateStyle: "short" });
const LONDON_TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "numeric", minute: "2-digit", hour12: true });
const LONDON_WEEKDAY = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "short" });

/** "Tonight, 7:00 pm" or "Saturday 12 Dec, 7:00 pm". */
function planWhen(startTime: string, nowMs: number): string {
  const at = new Date(Date.parse(startTime));
  const day = LONDON_DAY.format(at) === LONDON_DAY.format(new Date(nowMs)) ? "Tonight" : LONDON_WEEKDAY.format(at);
  return `${day}, ${LONDON_TIME.format(at)}`;
}

/** The account's own plans, or null while the read runs or when it failed. */
function useOwnPlans(userId: string | null): PlanSummary[] | null {
  const [read, setRead] = useState<{ userId: string; plans: PlanSummary[] | null } | null>(null);
  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    void (async () => {
      try {
        // Pages come newest-created first, so the plan for tonight can sit on any page.
        const all: PlanSummary[] = [];
        for (let page = 0; page < OWN_PLAN_PAGES_MAX && !controller.signal.aborted; page += 1) {
          const response = await authedFetch(
            `/api/plans?offset=${all.length}`,
            { signal: controller.signal, cache: "no-store" },
            { requiresIdentity: true },
          );
          if (!response.ok) {
            discardBody(response);
            throw new Error("plans");
          }
          const body = (await response.json()) as SavedPlanPage | null;
          if (!Array.isArray(body?.plans)) throw new Error("plans");
          all.push(...body.plans);
          if (body.plans.length === 0 || all.length >= body.total) break;
        }
        if (!controller.signal.aborted) setRead({ userId, plans: all.filter((plan) => isPlanId(plan.id)) });
      } catch {
        if (!controller.signal.aborted) setRead({ userId, plans: null });
      }
    })();
    return () => controller.abort();
  }, [userId]);
  return read && read.userId === userId ? read.plans : null;
}

function YourPlanCard({ plan, nowMs }: { plan: PlanSummary; nowMs: number }) {
  const handle = useAuth().handle ?? "";
  const detail = usePlanCardDetail(plan.id, handle);
  const stops = detail?.stops.map((stop) => stop.name) ?? [];
  return (
    <li className="tonightGlassRow" data-testid="tonight-your-plan">
      <div className="tonightGlassThumb">
        <span className="tonightGlassArt" aria-hidden="true">🍻</span>
        <span className="tonightGlassBadge">Your plan</span>
      </div>
      <div className="tonightGlassBody">
        <span className="tonightGlassMeta">You</span>
        <h3 className="tonightGlassTitle"><Link<string> href={`/plan/${plan.id}` as Route} prefetch={false}>{plan.title}</Link></h3>
        <p className="tonightGlassDetail"><Clock size={14} aria-hidden="true" /> {planWhen(plan.startTime, nowMs)}</p>
        {stops.length ? <p className="tonightGlassDetail"><MapPin size={14} aria-hidden="true" /> {stops.join(" → ")}</p> : null}
        {detail?.perHead ? <p className="tonightGlassDetail">{detail.perHead} a head</p> : null}
      </div>
    </li>
  );
}

function PlanSummaryRow({ plan, nowMs }: { plan: PlanSummary; nowMs: number }) {
  return (
    <li className="tonightGlassRow">
      <div className="tonightGlassThumb">
        <span className="tonightGlassArt" aria-hidden="true">🍻</span>
        <span className="tonightGlassBadge">Your plan</span>
      </div>
      <div className="tonightGlassBody">
        <span className="tonightGlassMeta">You</span>
        <h3 className="tonightGlassTitle"><Link<string> href={`/plan/${plan.id}` as Route} prefetch={false}>{plan.title}</Link></h3>
        <p className="tonightGlassDetail"><Clock size={14} aria-hidden="true" /> {planWhen(plan.startTime, nowMs)}</p>
      </div>
    </li>
  );
}

export default function TonightPlans() {
  const userId = useAuth().user?.id ?? null;
  const plans = useOwnPlans(userId);
  const [nowMs] = useState(() => Date.now());
  const [drafting, setDrafting] = useState(false);
  const [filter, setFilter] = useState<"all" | "own">("all");
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    void Promise.resolve().then(() => setDrafting(planInProgress()));
  }, []);
  const upcoming = (plans ?? []).filter((plan) => {
    const start = Date.parse(plan.startTime);
    return Number.isFinite(start) && start >= nowMs - 6 * 60 * 60_000;
  }).sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime));
  const visible = showAll ? upcoming : upcoming.slice(0, INITIAL_VISIBLE_PLANS);
  const hiddenCount = upcoming.length - visible.length;
  return (
    <section className="tonightSection" aria-labelledby="tonight-your-events-title">
      <h2 className="tonightSectionTitle" id="tonight-your-events-title">Your Events</h2>
      <div className="tonightFilters" role="group" aria-label="Filter your events">
        {([ ["all", "All"], ["own", "Your plans"] ] as const).map(([value, label]) => (
          <button key={value} className="tonightChip" type="button" data-active={filter === value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>
        ))}
      </div>
      {visible.length ? (
        <>
          <ul className="tonightGlassList">
            {visible.map((plan, index) => (
              index === 0
                ? <YourPlanCard key={plan.id} plan={plan} nowMs={nowMs} />
                : <PlanSummaryRow key={plan.id} plan={plan} nowMs={nowMs} />
            ))}
          </ul>
          {hiddenCount > 0 ? (
            <button type="button" className="tonightChip" onClick={() => setShowAll(true)}>
              Show {hiddenCount} more
            </button>
          ) : null}
        </>
      ) : <p className="tonightGoingLine">{userId && plans === null ? "Your plans are loading or unavailable." : "Your plans will appear here."}</p>}
      <div data-primary-action="">
        <Link className="tonightPlanEntry" href="/plan" prefetch={false}>
          <span className="tonightPlanEntryTitle">{drafting ? "Continue planning" : "Plan your pub crawl"}</span>
        </Link>
      </div>
    </section>
  );
}
