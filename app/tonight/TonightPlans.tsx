"use client";

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { usePlanChatSent } from "@/components/plan/PlanChatSend";
import { RowList, RowListItem } from "@/components/ui/row-list";
import type { SavedPlanPage } from "@/lib/authorCrawlList";
import { authedFetch } from "@/lib/authedFetch";
import { planChatHref } from "@/lib/planChatSent";
import { isPlanId } from "@/lib/planId";
import { planInProgress } from "@/lib/planInProgress";
import { discardBody } from "@/lib/responseBody";
import { tonightPlans } from "@/lib/tonightPlans";

type PlanSummary = SavedPlanPage["plans"][number];

/** Open plans are few. This bounds the read for an account that holds many. */
const OWN_PLAN_PAGES_MAX = 5;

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
        for (let page = 0; page < OWN_PLAN_PAGES_MAX; page += 1) {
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

/** The stops of the plan this device holds a seat on, by name. Empty when unreadable. */
function usePlanStops(planId: string | null): string[] {
  const [stops, setStops] = useState<{ planId: string; names: string[] } | null>(null);
  useEffect(() => {
    if (!planId) return;
    const controller = new AbortController();
    void fetch(`/api/plans/${encodeURIComponent(planId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          discardBody(response);
          return;
        }
        const body = (await response.json()) as { stops?: unknown } | null;
        const names = Array.isArray(body?.stops)
          ? body.stops
            .filter((stop): stop is { venueName: string; position: number } =>
              Boolean(stop) && typeof stop.venueName === "string" && typeof stop.position === "number")
            .sort((a, b) => a.position - b.position)
            .map((stop) => stop.venueName)
          : [];
        if (!controller.signal.aborted) setStops({ planId, names });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [planId]);
  return stops && stops.planId === planId ? stops.names : [];
}

function YourPlanCard({ plan, nowMs }: { plan: PlanSummary; nowMs: number }) {
  const chatId = usePlanChatSent(plan.id);
  const stops = usePlanStops(plan.id);
  const planHref = `/plan/${plan.id}` as Route;
  return (
    <section className="tonightYourPlan" aria-labelledby="tonight-your-plan-title" data-testid="tonight-your-plan">
      <p className="tonightYourPlanWhen">Your plan · {planWhen(plan.startTime, nowMs)}</p>
      <h2 className="tonightYourPlanTitle" id="tonight-your-plan-title">
        <Link<string> href={planHref} prefetch={false}>{plan.title}</Link>
      </h2>
      {stops.length > 0 ? <p className="tonightYourPlanStops">{stops.join(" → ")}</p> : null}
      <div data-primary-action="">
        <Link<string> className="tonightYourPlanAction" href={chatId ? planChatHref(chatId, plan.id) : planHref} prefetch={false}>
          {chatId ? "Open the chat" : "Open the plan"}
        </Link>
      </div>
    </section>
  );
}

/**
 * Tonight holds planning: the plan you have, the door to a new one, and your
 * other plans. The plan you have spends the page's one coral. Without one, the
 * door to a new plan does.
 */
export default function TonightPlans() {
  const userId = useAuth().user?.id ?? null;
  const plans = useOwnPlans(userId);
  const [nowMs] = useState(() => Date.now());
  const [drafting, setDrafting] = useState(false);
  // Storage is read after mount, so the prerendered page and the first paint agree.
  useEffect(() => {
    void Promise.resolve().then(() => setDrafting(planInProgress()));
  }, []);
  const { lead, others } = tonightPlans(plans ?? [], nowMs);
  const entry = (
    <Link className="tonightPlanEntry" data-lead={lead ? undefined : ""} href="/plan" prefetch={false}>
      <span className="tonightPlanEntryTitle">{drafting ? "Continue planning" : "Plan your pub crawl"}</span>
      <span className="tonightPlanEntryLine">Pick the pubs, then send it to your mates</span>
    </Link>
  );
  return (
    <>
      {lead ? <YourPlanCard plan={lead} nowMs={nowMs} /> : null}
      <section className="tonightSection tonightPlanSection" aria-label="Plan your pub crawl">
        {lead ? entry : <div data-primary-action="">{entry}</div>}
        {others.length > 0 ? (
          <>
            <h2 className="tonightSectionTitle">My plans</h2>
            <RowList className="tonightMyPlans">
              {others.map((plan) => (
                <RowListItem key={plan.id} href={`/plan/${plan.id}` as Route} title={plan.title} meta={planWhen(plan.startTime, nowMs)} />
              ))}
            </RowList>
          </>
        ) : null}
      </section>
    </>
  );
}
